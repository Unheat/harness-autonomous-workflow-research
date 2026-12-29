```json
{
  "goalContract": {
    "id": "click-edit-pathlike",
    "goal": "Allow click.edit(filename=...) to accept pathlib.Path and other os.PathLike[str] paths, individually or within an iterable, while preserving existing text and filename editing behavior.",
    "nonGoals": [
      "Do not add support for bytes paths.",
      "Do not change editor detection, editor command quoting, or temporary-file editing behavior.",
      "Do not widen unrelated APIs such as click.open_file, click.Path, or click.launch.",
      "Do not add dependencies or change supported Python versions."
    ],
    "acceptanceCriteria": [
      "The public click.edit signature accepts os.PathLike[str] as filename, both directly and as elements of an iterable alongside str values.",
      "Passing a pathlib.Path as filename edits that file, returns None, and passes a normalized string path to the editor.",
      "An iterable containing PathLike objects and strings is forwarded to the editor in its original order as normalized string arguments.",
      "Existing filename behavior for str, Iterable[str], and None remains unchanged.",
      "Runtime tests cover single PathLike, PathLike iterable, and backward-compatible filename inputs.",
      "Static typing coverage demonstrates that click.edit(filename=pathlib.Path(...)) type-checks, and strict mypy and pyright checks pass.",
      "The edit parameter documentation and CHANGES.md describe PathLike support with a reference to issue 2869."
    ],
    "verificationCommands": [
      "uv run --locked --no-default-groups --group tests --group typing pytest -q tests/test_termui.py",
      "uv run --locked --no-default-groups --group typing mypy",
      "uv run --locked --no-default-groups --group typing pyright --ignoreexternal --verifytypes click"
    ],
    "allowedPaths": [
      "src/click/termui.py",
      "src/click/_termui_impl.py",
      "tests/test_termui.py",
      "tests/typing/typing_edit.py",
      "docs/utils.md",
      "CHANGES.md"
    ],
    "stopConditions": [
      "Stop and escalate if PathLike support requires changing behavior or types outside the allowed paths.",
      "Stop and escalate if satisfying the type checks requires relaxing the repository's mypy or pyright configuration or adding a dependency.",
      "Stop and escalate if the focused tests reveal an unrelated regression in editor invocation or text editing."
    ],
    "budget": {
      "maxUsd": 5,
      "maxMinutes": 45
    },
    "baseSha": "2103e157683c5e4cadc8ee1838df526a54bde9a4"
  },
  "taskGraph": {
    "revision": 1,
    "concurrencyBudget": 2,
    "tasks": [
      {
        "id": "task-1",
        "kind": "bug",
        "profile": "swe-workflow",
        "title": "Accept PathLike filenames in click.edit",
        "objective": "Update termui.edit and the internal editor file dispatch so a single os.PathLike[str] filename or an iterable mixing PathLike[str] and str values is accepted and normalized to strings before launching the editor. Add focused runtime tests, a static typing fixture, parameter documentation, and a changelog entry while preserving existing behavior.",
        "dependsOn": [],
        "owns": [
          "src/click/termui.py",
          "src/click/_termui_impl.py",
          "tests/test_termui.py",
          "tests/typing/typing_edit.py",
          "docs/utils.md",
          "CHANGES.md"
        ],
        "mustNotTouch": [
          "src/click/types.py",
          "src/click/utils.py",
          "src/click/testing.py",
          "src/click/__init__.py",
          "pyproject.toml",
          "uv.lock",
          ".github/"
        ],
        "acceptanceCriteria": [
          "termui.edit annotates filename to accept os.PathLike[str] directly and within cabc.Iterable[str | os.PathLike[str]], while retaining None support.",
          "A single pathlib.Path is distinguished from an iterable, converted with os.fspath, and passed to the editor as a one-element filename collection.",
          "Iterables of PathLike objects and strings are converted to strings without changing order or existing shell-safe argument handling.",
          "Editor.edit_files accommodates the accepted filename element type without requiring callers to pre-convert paths.",
          "tests/test_termui.py verifies single PathLike editing, mixed PathLike/string iterable forwarding, and existing str and iterable behavior.",
          "tests/typing/typing_edit.py verifies that Path and iterable path inputs, including expected return types, satisfy mypy and pyright.",
          "The edit docstring and docs/utils.md mention path-like filename support, and CHANGES.md has an entry under 8.5.0 referencing issue 2869."
        ],
        "verificationCommands": [
          "uv run --locked --no-default-groups --group tests --group typing pytest -q tests/test_termui.py",
          "uv run --locked --no-default-groups --group typing mypy",
          "uv run --locked --no-default-groups --group typing pyright --ignoreexternal --verifytypes click"
        ],
        "stopCondition": "Stop and escalate if the change requires modifying paths outside owns, altering unrelated editor behavior, relaxing mypy or pyright settings, or adding dependencies.",
        "doneCondition": "PathLike filename support, focused runtime and static typing coverage, documentation, and changelog updates are complete in the owned paths, and the focused pytest, mypy, and pyright commands pass.",
        "baseCommit": "2103e157683c5e4cadc8ee1838df526a54bde9a4"
      }
    ]
  }
}
```