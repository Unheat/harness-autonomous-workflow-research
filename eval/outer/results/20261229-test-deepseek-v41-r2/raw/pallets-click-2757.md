```json
{
  "goalContract": {
    "id": "click-2757-standalone-docs",
    "goal": "Document how to package a Click project with Briefcase so it can be distributed as a standalone executable that does not require a separate Python installation or dependency setup.",
    "nonGoals": [
      "Do not change Click's library code or tests.",
      "Do not build or commit an example executable or Briefcase bundle.",
      "Do not document PyInstaller, cx_Freeze, PyApp, or other packaging tools.",
      "Do not add packaging automation to CI."
    ],
    "acceptanceCriteria": [
      "A new documentation page explains the Click project requirements for Briefcase, including exposing the Click command and supplying a __main__.py entry point.",
      "The page describes configuring Briefcase in pyproject.toml and the briefcase dev, briefcase create, and briefcase package workflow.",
      "The page explains that the packaged application runs without a separately installed Python runtime or dependencies, and links to Briefcase documentation for platform and configuration details.",
      "The new page is included in the How to Guides navigation in docs/index.rst, and the documentation builds with warnings treated as errors."
    ],
    "verificationCommands": [
      "git diff --check",
      "sphinx-build -E -W -b dirhtml docs docs/_build/dirhtml"
    ],
    "allowedPaths": [
      "docs/standalone.md",
      "docs/index.rst"
    ],
    "stopConditions": [
      "Stop if the documentation change requires modifying library code, tests, packaging configuration, or files outside the allowed paths.",
      "Stop if implementing the instructions requires running Briefcase or verifying platform-specific bundles, which is outside this documentation task.",
      "Stop if the Sphinx documentation build fails because required documentation dependencies are unavailable or because of pre-existing unrelated warnings."
    ],
    "budget": {
      "maxUsd": 5,
      "maxMinutes": 60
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
        "title": "Document packaging a Click application with Briefcase",
        "objective": "Add a How to Guides page for building a standalone executable from a Click project with Briefcase. Describe the project layout and entry point needed to invoke the Click command, configuring Briefcase in pyproject.toml, and using briefcase dev, briefcase create, and briefcase package. Explain the resulting executable's independence from a separately installed Python environment and link to Briefcase documentation for further platform details. Add the page to the How to Guides toctree.",
        "dependsOn": [],
        "owns": [
          "docs/standalone.md",
          "docs/index.rst"
        ],
        "mustNotTouch": [
          "src/",
          "tests/",
          "pyproject.toml",
          "docs/conf.py",
          "docs/_build/"
        ],
        "acceptanceCriteria": [
          "docs/standalone.md contains a focused guide grounded in the issue's Briefcase workflow, including the Click entry point and __main__.py requirement.",
          "The guide includes a Briefcase configuration example in pyproject.toml and the briefcase dev, briefcase create, and briefcase package commands.",
          "The guide states that the packaged result is a standalone executable and links to Briefcase documentation for supported platforms and complete configuration details.",
          "docs/index.rst links standalone to the How to Guides section.",
          "git diff --check and the Sphinx dirhtml build complete successfully with warnings treated as errors."
        ],
        "verificationCommands": [
          "git diff --check",
          "sphinx-build -E -W -b dirhtml docs docs/_build/dirhtml"
        ],
        "stopCondition": "Stop and report if the task requires editing code, tests, packaging configuration, or any file outside the owned paths, or if the required Sphinx environment is unavailable.",
        "doneCondition": "docs/standalone.md documents the complete Briefcase workflow for a Click project, is linked from docs/index.rst, and both verification commands pass without modifying files outside the owned paths.",
        "baseCommit": "878de46100e9c29aea9dab5b385b8116863cb5e3"
      }
    ]
  }
}
```