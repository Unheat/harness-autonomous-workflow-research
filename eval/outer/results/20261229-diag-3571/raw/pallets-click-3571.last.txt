```json
{
  "goalContract": {
    "id": "click-progressbar-show-pos-final",
    "goal": "Make click.progressbar render the full final position (pos/length) when show_pos=True and update_min_steps does not divide length, so the final line reports e.g. 20/20 instead of 14/20.",
    "nonGoals": [
      "Do not change the default percentage or bar rendering for show_pos=False.",
      "Do not change the semantics or default of update_min_steps for intermediate updates.",
      "Do not alter the format_output option or non-TTY output behavior."
    ],
    "acceptanceCriteria": [
      "Iterating a progressbar with length=20, show_pos=True, and update_min_steps=7 ends with a final rendered line showing 20/20.",
      "The bar is fully filled and the final position equals the iterable length when iteration completes, regardless of the remainder of length modulo update_min_steps.",
      "Intermediate updates still respect update_min_steps: relayout only occurs after the accumulated intervals reach the threshold.",
      "Existing progressbar tests in tests/test_termui.py continue to pass."
    ],
    "verificationCommands": [
      "python -m pytest tests/test_termui.py -q"
    ],
    "allowedPaths": [
      "src/click/_termui_impl.py",
      "tests/test_termui.py",
      "CHANGES.md"
    ],
    "stopConditions": [
      "A fix requires changing public progressbar API signatures or defaults.",
      "The final-position fix breaks existing progressbar formatting tests in ways not explained by an incorrect expectation.",
      "The change would extend beyond progressbar final rendering in src/click/_termui_impl.py."
    ],
    "budget": {
      "maxUsd": 5,
      "maxMinutes": 60
    },
    "baseSha": "8b44edfff7d9a6c895fa804148c16b3a0bc9efb5"
  },
  "taskGraph": {
    "revision": 1,
    "concurrencyBudget": 2,
    "tasks": [
      {
        "id": "task-1",
        "kind": "bug",
        "profile": "swe-workflow",
        "title": "Render full completion for progressbar with show_pos and update_min_steps",
        "objective": "In src/click/_termui_impl.py, ensure the final render when a progressbar finishes accounts for any pending _completed_intervals that did not reach update_min_steps, so self.pos reaches self.length and format_pos() reports length/length with show_pos=True. Add regression tests in tests/test_termui.py covering length not divisible by update_min_steps (e.g. length=20, update_min_steps=7) asserting the final rendered output shows 20/20 and existing update_min_steps behavior is unchanged.",
        "dependsOn": [],
        "owns": [
          "src/click/_termui_impl.py",
          "tests/test_termui.py",
          "CHANGES.md"
        ],
        "mustNotTouch": [
          "src/click/termui.py",
          "src/click/core.py",
          "docs/"
        ],
        "acceptanceCriteria": [
          "A progressbar iterated to completion with show_pos=True and update_min_steps=7 over range(20) produces a final line containing '20/20'.",
          "The final formatted bar is completely filled at completion.",
          "update_min_steps still suppresses intermediate renders below the threshold (existing test_progress_bar_update_min_steps passes).",
          "Full tests/test_termui.py suite passes."
        ],
        "verificationCommands": [
          "python -m pytest tests/test_termui.py -q"
        ],
        "stopCondition": "Stop and report if progressbar final-state rendering overlaps termui proxies, public API signatures, or non-TTY output paths in a way that requires broader design changes.",
        "doneCondition": "Implementation and regression tests are committed on the lane branch, the full tests/test_termui.py suite passes, and the final progressbar line shows full completion with show_pos=True and update_min_steps not dividing length.",
        "baseCommit": "8b44edfff7d9a6c895fa804148c16b3a0bc9efb5"
      }
    ]
  }
}
```