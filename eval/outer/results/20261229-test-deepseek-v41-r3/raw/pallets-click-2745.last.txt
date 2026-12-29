```json
{
  "goalContract": {
    "id": "click-2745-default-map-docs",
    "goal": "Document how Click 8 resolves and type-converts values supplied through Context.default_map before parameter callbacks run, including the required value shape for multi-value options.",
    "nonGoals": [
      "Do not restore Click 7.1.2 parsing or type-conversion behavior.",
      "Do not change runtime behavior in src/click.",
      "Do not add or modify tests.",
      "Do not consult upstream issues, pull requests, or other network resources."
    ],
    "acceptanceCriteria": [
      "Documentation explains that default_map values are type cast and validated by the parameter just like values from other sources before the parameter callback runs.",
      "Documentation explains that an eager callback which mutates ctx.default_map must supply a value matching the target parameter's nargs and multiple shape, so an option with nargs=2 requires an iterable of two values instead of a string.",
      "Documentation includes an executable Sphinx example demonstrating a valid default_map entry for a multi-value option.",
      "The documentation builds with warnings treated as errors and the change contains no files outside the declared leases."
    ],
    "verificationCommands": [
      "sphinx-build -E -W -b dirhtml docs docs/_build/dirhtml",
      "git diff --check"
    ],
    "allowedPaths": [
      "docs/commands.md",
      "docs/click-concepts.md"
    ],
    "stopConditions": [
      "The implementation contradicts the intended documentation, or a runtime change would be required.",
      "The Sphinx build cannot run because of unrelated missing dependencies or an existing build failure.",
      "The work requires editing files outside the allowed documentation paths."
    ],
    "budget": {
      "maxUsd": 2,
      "maxMinutes": 20
    },
    "baseSha": "8a2b48901a08b3d2ec3a9bbd151948a9765368c6"
  },
  "taskGraph": {
    "revision": 1,
    "concurrencyBudget": 2,
    "tasks": [
      {
        "id": "task-1",
        "kind": "docs",
        "profile": "direct",
        "title": "Document default_map type conversion and eager callback value shapes",
        "objective": "Update the default_map guidance in docs/commands.md and the callback timing guidance in docs/click-concepts.md to explain that default_map values are converted and validated by the target parameter before its callback runs, and that callbacks mutating default_map must provide values matching the parameter's nargs and multiple shape. Illustrate a valid multi-value default_map entry with an executable Sphinx example.",
        "dependsOn": [],
        "owns": [
          "docs/commands.md",
          "docs/click-concepts.md"
        ],
        "mustNotTouch": [
          "src/click",
          "tests",
          "CHANGES.rst"
        ],
        "acceptanceCriteria": [
          "docs/commands.md states that values loaded from Context.default_map undergo the parameter's normal type conversion and validation before callbacks run.",
          "docs/commands.md explains that options with nargs greater than one or multiple=True require an iterable of the expected size in default_map, and that a string is rejected for such an option.",
          "docs/click-concepts.md makes clear that parameter callbacks receive values after conversion, so an eager callback that populates ctx.default_map must construct values in the target parameter's expected shape.",
          "An executable Sphinx example demonstrates a valid multi-value default_map value without relying on Click 7 behavior.",
          "The Sphinx build succeeds with warnings treated as errors, git diff --check passes, and only the two owned documentation files are modified."
        ],
        "verificationCommands": [
          "sphinx-build -E -W -b dirhtml docs docs/_build/dirhtml",
          "git diff --check"
        ],
        "stopCondition": "Stop and escalate if the documentation would need to describe behavior different from src/click, if the Sphinx build fails for reasons unrelated to the change, or if files outside the owned docs pages must be edited.",
        "doneCondition": "Both documentation pages accurately describe default_map conversion, callback timing, and the required shape for multi-value defaults; the executable example is present; the Sphinx build and diff check pass; and only docs/commands.md and docs/click-concepts.md are changed.",
        "baseCommit": "8a2b48901a08b3d2ec3a9bbd151948a9765368c6"
      }
    ]
  }
}
```