```json
{
  "goalContract": {
    "id": "click-briefcase-packaging",
    "goal": "Document how to package a Click application as a standalone executable with Briefcase and link the new guide from the Click documentation.",
    "nonGoals": [
      "Do not implement a Briefcase integration or add Briefcase as a dependency.",
      "Do not change Click runtime code, tests, or packaged examples.",
      "Do not write separate guides for PyInstaller, cx_Freeze, or PyApp."
    ],
    "acceptanceCriteria": [
      "A new documentation page explains packaging a Click project with Briefcase, including adding Briefcase configuration to pyproject.toml, creating __main__.py to invoke the Click command, and running briefcase dev, briefcase create, and briefcase package.",
      "The new guide is linked from the How to Guides section of docs/index.rst.",
      "The documentation builds cleanly with warnings treated as errors."
    ],
    "verificationCommands": [
      "tox -e docs",
      "rg -n \"[Bb]riefcase\" docs/index.rst docs/packaging.md",
      "git diff --check"
    ],
    "allowedPaths": [
      "docs/packaging.md",
      "docs/index.rst"
    ],
    "stopConditions": [
      "The documentation build fails for reasons unrelated to the new page.",
      "Briefcase behavior needed for the guide cannot be grounded in the issue snapshot or repository without network access.",
      "The task requires changing files outside the allowed paths."
    ],
    "budget": {
      "maxUsd": 5,
      "maxMinutes": 60
    },
    "baseSha": "878de46100e9c29aea9dab5b385b8116863cb5e3"
  },
  "taskGraph": {
    "revision": 1,
    "concurrencyBudget": 2,
    "tasks": [
      {
        "id": "task-1",
        "kind": "docs",
        "profile": "direct",
        "title": "Document standalone Click applications with Briefcase",
        "objective": "Add docs/packaging.md describing how to package a Click application as a standalone executable with Briefcase, covering the pyproject.toml setup, the __main__.py entry point, and briefcase dev/create/package usage. Link the page from docs/index.rst under How to Guides.",
        "dependsOn": [],
        "owns": [
          "docs/packaging.md",
          "docs/index.rst"
        ],
        "mustNotTouch": [
          "src/",
          "tests/",
          "examples/",
          "pyproject.toml"
        ],
        "acceptanceCriteria": [
          "docs/packaging.md explains how to add Briefcase configuration to pyproject.toml and create __main__.py to invoke the Click command.",
          "docs/packaging.md documents using briefcase dev to test the application and briefcase create and briefcase package to produce a standalone executable.",
          "docs/index.rst links to docs/packaging.md from the How to Guides toctree.",
          "New documentation builds successfully under Sphinx with warnings treated as errors."
        ],
        "verificationCommands": [
          "tox -e docs",
          "rg -n \"[Bb]riefcase\" docs/index.rst docs/packaging.md",
          "git diff --check"
        ],
        "stopCondition": "Stop and report if the Sphinx docs environment is unavailable, the documentation build fails for reasons unrelated to this change, or the required Briefcase details cannot be determined without network access.",
        "doneCondition": "docs/packaging.md and the docs/index.rst link are committed on the lane branch, and tox -e docs, the Briefcase content check, and git diff --check pass.",
        "baseCommit": "878de46100e9c29aea9dab5b385b8116863cb5e3"
      }
    ]
  }
}
```