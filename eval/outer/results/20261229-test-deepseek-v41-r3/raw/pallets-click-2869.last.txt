```json
{
  "goalContract": {
    "id": "click-edit-pathlike-2869",
    "goal": "Make click.edit's filename parameter accept os.PathLike[str] values, including pathlib.Path, in both single-file and iterable forms while preserving existing text-editing and string-filename behavior.",
    "nonGoals": [
      "Do not add support for bytes paths or change unrelated terminal UI APIs.",
      "Do not alter editor selection, environment forwarding, subprocess error handling, or multi-file invocation semantics.",
      "Do not change click.edit's return values or text-editing overloads."
    ],
    "acceptanceCriteria": [
      "The public overload and implementation annotations for edit(filename=...) accept os.PathLike[str] for a single filename and os.PathLike[str] elements in an iterable.",
      "Calling click.edit(filename=pathlib.Path(...), editor=...) edits the target file and returns None, and an iterable of Path objects is passed to the editor as string path arguments in order.",
      "Existing str filename, Iterable[str], filename=None text editing, and editor quoting and multi-file behavior remain unchanged.",
      "Runtime tests in tests/test_termui.py cover a single Path and an iterable of Paths, and a fixture under tests/typing type-checks Path calls with mypy and pyright.",
      "CHANGES.md records the new filename support for issue 2869."
    ],
    "verificationCommands": [
      "python -m pytest -q",
      "mypy",
      "pyright --ignoreexternal --verifytypes click",
      "ruff check src/click tests"
    ],
    "allowedPaths": [
      "src/click/termui.py",
      "src/click/_termui_impl.py",
      "tests/test_termui.py",
      "tests/typing/typing_edit.py",
      "CHANGES.md"
    ],
    "stopConditions": [
      "Stop and escalate if the change requires files outside allowedPaths, if existing click.edit string or iterable behavior cannot be preserved, or if mypy and pyright require conflicting public signatures."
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
        "kind": "feature",
        "profile": "swe-workflow",
        "title": "Accept pathlib.Path in click.edit filenames",
        "objective": "Extend click.edit filename typing and runtime normalization so pathlib.Path and other os.PathLike[str] values work as a single filename or as elements of an iterable, while continuing to pass string paths to the editor and preserving existing string and text-editing behavior.",
        "dependsOn": [],
        "owns": [
          "src/click/termui.py",
          "src/click/_termui_impl.py",
          "tests/test_termui.py",
          "tests/typing/typing_edit.py",
          "CHANGES.md"
        ],
        "mustNotTouch": [
          "src/click/_compat.py",
          "src/click/utils.py",
          "src/click/__init__.py",
          "docs"
        ],
        "acceptanceCriteria": [
          "edit's overloads and implementation accept os.PathLike[str] and iterable os.PathLike[str] values in filename, and calls using pathlib.Path type-check under both mypy and pyright.",
          "A single Path and an iterable of Paths edit the intended files at runtime, with path values converted with os.fspath before invocation so the editor receives string arguments and preserves input order.",
          "Regression tests cover a Path filename, an iterable of Path filenames, and existing str behavior; tests/typing/typing_edit.py exercises single and iterable Path calls.",
          "CHANGES.md includes an entry noting PathLike filename support for issue 2869.",
          "No public behavior outside filename acceptance and normalization changes."
        ],
        "verificationCommands": [
          "python -m pytest -q tests/test_termui.py",
          "mypy",
          "pyright --ignoreexternal --verifytypes click",
          "ruff check src/click tests"
        ],
        "stopCondition": "Stop and escalate if changes are needed outside owns and allowedPaths, if Path normalization conflicts with Editor.edit_files' contract, or if existing edit tests fail for reasons unrelated to this change.",
        "doneCondition": "click.edit accepts and correctly handles PathLike filenames at runtime and in static typing, regression and typing tests pass, and CHANGES.md is updated.",
        "baseCommit": "2103e157683c5e4cadc8ee1838df526a54bde9a4"
      }
    ]
  }
}
```