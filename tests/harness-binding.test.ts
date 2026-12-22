import { describe, expect, it } from "bun:test";
import { resolve } from "node:path";
import {
  createHarnessBinding,
  loadHarnessBinding,
  parseHarnessBindingYaml,
  WORKER_STARTS,
  BRIEF_MODES,
  COLLECT_MODES,
  HELPER_MODES,
  ORCHESTRATOR_WHERE,
} from "../packages/adaptive-workflow/src/harness-binding.js";
import { ValidationError } from "../packages/adaptive-workflow/src/errors.js";

const repoRoot = resolve(import.meta.dir, "..");

const valid = {
  id: "freebuff",
  transport: "session",
  orchestrator: { where: "current-session" },
  worker: {
    start: "tmux",
    command: "freebuff --trust-agents",
    model: "DeepSeek V4.1 Flash Fast",
    effort: "Max",
    brief: "paste",
    collect: "report-file",
  },
  helpers: { mode: "subagent" },
  timeoutMinutes: 30,
};

const accountBinding = {
  id: "muse",
  transport: "account",
  orchestrator: { where: "account", handle: "@lead" },
  worker: { handles: ["@backend", "@docs"], brief: "message", collect: "report-file" },
  helpers: { mode: "registry" },
  timeoutMinutes: 45,
};

describe("harness binding config", () => {
  it("loads the Freebuff binding by explicit id with the spec 016 fields", () => {
    const binding = loadHarnessBinding("freebuff", { root: repoRoot });
    expect(binding).toEqual(valid);
    expect(Object.isFrozen(binding)).toBe(true);
    expect(Object.isFrozen(binding.worker)).toBe(true);
    expect(Object.isFrozen(binding.helpers)).toBe(true);
  });

  it("rejects a missing binding file and never guesses another id", () => {
    expect(() => loadHarnessBinding("muse", { root: repoRoot })).toThrow(/not found/);
    expect(() => loadHarnessBinding("missing", { root: repoRoot })).toThrow(ValidationError);
    expect(() => loadHarnessBinding("../freebuff", { root: repoRoot })).toThrow(/kebab-case/);
    expect(() => loadHarnessBinding("Freebuff", { root: repoRoot })).toThrow(/kebab-case/);
    expect(() => loadHarnessBinding("", { root: repoRoot })).toThrow(/non-empty/);
  });

  it("parses YAML and validates a cli session binding and an account binding", () => {
    const cli = parseHarnessBindingYaml(
      `id: codex\ntransport: session\norchestrator:\n  where: account\n  handle: "@lead"\nworker:\n  start: cli\n  command: "codex exec"\n  brief: stdin\n  collect: stdout\nhelpers:\n  mode: inline\ntimeoutMinutes: 10\n`,
      { id: "codex" },
    );
    expect(cli.worker.start).toBe("cli");
    expect(cli.worker.brief).toBe("stdin");
    expect(cli.worker.collect).toBe("stdout");
    expect(cli.orchestrator).toEqual({ where: "account", handle: "@lead" });
    expect(cli.helpers.mode).toBe("inline");
    const account = createHarnessBinding(accountBinding);
    expect(account.transport).toBe("account");
    expect(account.worker.handles).toEqual(["@backend", "@docs"]);
    expect(account.worker.brief).toBe("message");
    expect(account.worker.start).toBeUndefined();
  });

  it("lists the allowed enum values", () => {
    expect([...WORKER_STARTS]).toEqual(["tmux", "cli"]);
    expect([...BRIEF_MODES]).toEqual(["paste", "stdin", "message"]);
    expect([...COLLECT_MODES]).toEqual(["report-file", "stdout"]);
    expect([...HELPER_MODES]).toEqual(["subagent", "registry", "inline"]);
    expect([...ORCHESTRATOR_WHERE]).toEqual(["current-session", "account"]);
  });

  it("rejects wrong required pairs and missing session fields", () => {
    const bad = (patch: Record<string, unknown>) => createHarnessBinding({ ...valid, ...patch });
    expect(() => bad({ worker: { ...valid.worker, brief: "stdin" } })).toThrow(/brief must be "paste"/);
    expect(() => bad({ worker: { ...valid.worker, collect: "stdout" } })).toThrow(/collect must be "report-file"/);
    const cli = { ...valid.worker, start: "cli", brief: "stdin", collect: "stdout" };
    expect(() => bad({ worker: { ...cli, brief: "paste" } })).toThrow(/brief must be "stdin"/);
    expect(() => bad({ worker: { ...cli, collect: "report-file" } })).toThrow(/collect must be "stdout"/);
    expect(() => bad({ worker: { ...valid.worker, start: undefined } })).toThrow(/worker.start/);
    expect(() => bad({ worker: { ...valid.worker, command: "" } })).toThrow(/worker.command/);
    expect(
      bad({ worker: { ...valid.worker, start: "cli", brief: "stdin", collect: "stdout", command: "x", model: "m", effort: "Max" } }).worker.start,
    ).toBe("cli");
    expect(() => bad({ worker: { ...valid.worker, model: undefined, effort: "Max" } })).toThrow(/effort requires worker.model/);
  });

  it("rejects account fields on session bindings and session fields on account bindings", () => {
    expect(() =>
      createHarnessBinding({ ...valid, worker: { ...valid.worker, handles: ["@a"] } }),
    ).toThrow(/unknown field "handles"/);
    expect(() =>
      createHarnessBinding({ ...accountBinding, worker: { ...accountBinding.worker, brief: "paste" } }),
    ).toThrow(/brief must be "message"/);
    expect(() =>
      createHarnessBinding({ ...accountBinding, worker: { ...accountBinding.worker, collect: "stdout" } }),
    ).toThrow(/collect must be "report-file"/);
    expect(() =>
      createHarnessBinding({ ...accountBinding, worker: { ...accountBinding.worker, handles: [] } }),
    ).toThrow(/worker.handles/);
    expect(() =>
      createHarnessBinding({ ...accountBinding, worker: { handles: ["@a"], brief: "message", collect: "report-file", start: "tmux" } }),
    ).toThrow(/unknown field "start"/);
    expect(() =>
      createHarnessBinding({ ...accountBinding, worker: { handles: ["@a"], brief: "message", collect: "report-file", model: "m" } }),
    ).toThrow(/unknown field "model"/);
  });

  it("rejects unsupported transports, invalid orchestrators, helpers and timeouts", () => {
    expect(() => createHarnessBinding({ ...valid, transport: "subagent" })).toThrow(/not a worker binding/);
    expect(() => createHarnessBinding({ ...valid, transport: "inline" })).toThrow(/not a worker binding/);
    expect(() => createHarnessBinding({ ...valid, transport: "tmux" })).toThrow(/must be one of/);
    expect(() => createHarnessBinding({ ...valid, orchestrator: {} })).toThrow(/orchestrator.where/);
    expect(() => createHarnessBinding({ ...valid, orchestrator: { where: "account" } })).toThrow(/orchestrator.handle/);
    expect(() =>
      createHarnessBinding({ ...valid, orchestrator: { where: "current-session", handle: "@x" } }),
    ).toThrow(/unknown field "handle"/);
    expect(() => createHarnessBinding({ ...valid, helpers: { mode: "spawn" } })).toThrow(/helpers.mode/);
    expect(() => createHarnessBinding({ ...valid, helpers: {} })).toThrow(/helpers.mode/);
    expect(() => createHarnessBinding({ ...valid, timeoutMinutes: 0 })).toThrow(/timeoutMinutes/);
    expect(() => createHarnessBinding({ ...valid, timeoutMinutes: -5 })).toThrow(/timeoutMinutes/);
    expect(() => createHarnessBinding({ ...valid, timeoutMinutes: "30" })).toThrow(/timeoutMinutes/);
  });

  it("validates id, file name and unknown fields", () => {
    expect(() => createHarnessBinding({ ...valid, id: "" })).toThrow(/non-empty/);
    expect(() => createHarnessBinding({ ...valid, id: "Bad_ID" })).toThrow(/kebab-case/);
    expect(() => createHarnessBinding(valid, { expectedId: "other" })).toThrow(/must match file name/);
    expect(() => createHarnessBinding({ ...valid, extra: true })).toThrow(/unknown field "extra"/);
    expect(() => createHarnessBinding({ ...valid, helpers: { mode: "subagent", extra: 1 } })).toThrow(/unknown field "extra"/);
    expect(() => parseHarnessBindingYaml("id: [", { id: "x" })).toThrow(/invalid YAML|must be a mapping/);
    expect(() => parseHarnessBindingYaml("- a\n- b\n", { id: "x" })).toThrow(/mapping/);
    expect(() => parseHarnessBindingYaml("id: other\n", { id: "x" })).toThrow(/must match file name/);
  });
});
