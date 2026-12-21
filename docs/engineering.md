# Engineering Standards

Clean-code rules for this repository. They are always-on; `AGENTS.md` points here.

- **Unified Domain Models**: Abstract shared lifecycle states across distinct tools (Skills, MCPs, Hooks) using common contracts (`ResourceScope`, `EffectiveStatus`, `ResolutionEngine`).
- **Composition Over Inheritance**: Avoid inheritance (`extends`) across distinct tools or adapters. Compose small, pure utility functions and runners.
- **No Leaky Abstractions (LSP)**: Consumers must interact with clean interfaces without type assertions or downcasting to concrete adapters.
- **Decouple Core from Harness/UI (Interface Segregation)**: Core domain logic (catalog, symlinks, workspace resolution) must not depend on UI state or harness-specific CLI idiosyncrasies.
- **Decompose God Files (< 200 Lines)**: Keep modules single-responsibility and concise. Extract distinct functionality into dedicated files.
- **Parse at the Boundary, Fail Fast Internally**: Validate CLI flags, user inputs, and JSON configurations at entry boundaries. Never swallow errors with silent `catch` or mask corruption with excessive `?.`.
- **Impact Analysis**: Inspect all dependent callers when modifying data schemas, function signatures, or symlink contracts.
- **No Magic Numbers / Strings**: Extract timeouts, ports, and configuration keys into named constants in configuration modules.
