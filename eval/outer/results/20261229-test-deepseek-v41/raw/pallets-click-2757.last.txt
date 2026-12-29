```json
{
  "goalContract": {
    "id": "click-2757-standalone-app-docs",
    "goal": "Document how to package a Click CLI as a standalone executable with Briefcase and link the guide from Click's documentation.",
    "nonGoals": [
      "Document packaging with PyInstaller, cx_Freeze, PyApp, or other tools",
      "Change Click's runtime behavior, package metadata, or examples",
      "Add automated packaging tests or CI workflows"
    ],
    "acceptanceCriteria": [
      "A new docs/standalone.md guide explains the needed project layout: a Click command, a __main__.py that invokes it, and Briefcase configuration in pyproject.toml that declares Click as a dependency.",
      "The guide covers testing with briefcase dev -- <args> and producing a standalone executable with briefcase create and briefcase package, and explains that the packaged application includes Python and its dependencies.",
      "The guide is linked under How to Guides in docs/index.rst and follows the repository's MyST documentation style.",
      "The Sphinx documentation build completes with warnings treated as errors."
    ],
    "verificationCommands": [
      "uv run --locked --no-default-groups --group docs sphinx-build -E -W -b dirhtml docs docs/_build/dirhtml"
    ],
    "allowedPaths": [
      "docs/standalone.md",
      "docs/index.rst"
    ],
    "stopConditions": [
      "Stop and escalate if the guide cannot be completed without changing files outside the allowed paths or if the documentation build fails for reasons unrelated to this task.",
      "Stop and escalate if repository evidence is insufficient to describe Briefcase's required configuration without guessing."
    ],
    "budget": {
      "maxUsd": 3,
      "maxMinutes": 30
    },
    "baseSha": "878de46100e9c29aea9dab5b385b8116863cb5e3"
  },
  "taskGraph": {
    "revision": 1,
    "concurrencyBudget": 1,
    "tasks": [
      {
        "id": "task-1",
        "kind": "docs",
        "profile": "direct",
        "title": "Document standalone Click applications with Briefcase",
        "objective": "Add a docs/standalone.md guide that shows how to package a Click CLI as a standalone executable with Briefcase, including the __main__.py entry point, Briefcase settings in pyproject.toml, briefcase dev testing, and briefcase create/package steps; link the guide from the How to Guides toctree in docs/index.rst.",
        "dependsOn": [],
        "owns": [
          "docs/standalone.md",
          "docs/index.rst"
        ],
        "mustNotTouch": [
          "src",
          "tests",
          "pyproject.toml",
          "docs/conf.py"
        ],
        "acceptanceCriteria": [
          "A new docs/standalone.md guide explains the needed project layout: a Click command, a __main__.py that invokes it, and Briefcase configuration in pyproject.toml that declares Click as a dependency.",
          "The guide covers testing with briefcase dev -- <args> and producing a standalone executable with briefcase create and briefcase package, and explains that the packaged application includes Python and its dependencies.",
          "The guide uses the repository's MyST documentation style and is linked under How to Guides in docs/index.rst.",
          "The Sphinx documentation build completes with warnings treated as errors."
        ],
        "verificationCommands": [
          "uv run --locked --no-default-groups --group docs sphinx-build -E -W -b dirhtml docs docs/_build/dirhtml"
        ],
        "stopCondition": "Stop and escalate if completing the guide requires edits outside docs/standalone.md and docs/index.rst, if Briefcase configuration cannot be described accurately from repository evidence, or if the documentation build fails for unrelated reasons.",
        "doneCondition": "docs/standalone.md exists, docs/index.rst links it under How to Guides, and the Sphinx documentation build passes with no warnings.",
        "baseCommit": "878de46100e9c29aea9dab5b385b8116863cb5e3"
      }
    ]
  }
}
```