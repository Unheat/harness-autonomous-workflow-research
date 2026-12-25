import { describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  createHarnessBinding,
  loadHarnessBinding,
  parseHarnessBindingYaml,
  resolveHarnessBindingFile,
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
  helpers: { mode: "session" },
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

  it("loads the Capy binding as an account chief with fresh thread workers and subagent helpers", () => {
    const capy = loadHarnessBinding("capy", { root: repoRoot });
    expect(capy).toEqual({
      id: "capy",
      transport: "account",
      orchestrator: { where: "account", handle: "captain" },
      worker: { start: "thread", brief: "message", collect: "report-file" },
      helpers: { mode: "subagent" },
      timeoutMinutes: 120,
    });
    expect(capy.worker.handles).toBeUndefined();
  });

  it("rejects a missing binding file and never guesses another id", () => {
    expect(() => loadHarnessBinding("muse", { root: repoRoot })).toThrow(/not found/);
    expect(() => loadHarnessBinding("missing", { root: repoRoot })).toThrow(ValidationError);
    expect(() => loadHarnessBinding("../freebuff", { root: repoRoot })).toThrow(/kebab-case/);
    expect(() => loadHarnessBinding("Freebuff", { root: repoRoot })).toThrow(/kebab-case/);
    expect(() => loadHarnessBinding("", { root: repoRoot })).toThrow(/non-empty/);
  });

  it("loads only the selected binding when a workspace holds several harness bindings", () => {
    const root = mkdtempSync(join(tmpdir(), "aw-bindings-"));
    try {
      const dir = join(root, ".agents/skills/orchestrate/harnesses");
      mkdirSync(dir, { recursive: true });
      for (const id of ["freebuff", "capy"]) {
        writeFileSync(join(dir, `${id}.yaml`), readFileSync(join(repoRoot, `.agents/skills/orchestrate/harnesses/${id}.yaml`)));
      }
      writeFileSync(join(dir, "broken.yaml"), "id: broken\ntransport: [\n");
      const selected = loadHarnessBinding("capy", { root });
      expect(selected.id).toBe("capy");
      expect(selected.transport).toBe("account");
      expect(loadHarnessBinding("freebuff", { root }).id).toBe("freebuff");
      expect(() => loadHarnessBinding("broken", { root })).toThrow(/invalid YAML/);
      expect(() => loadHarnessBinding("missing", { root })).toThrow(/not found/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("resolves the exact binding file for the default layout and a custom directory", () => {
    expect(resolveHarnessBindingFile("capy", { root: repoRoot })).toBe(
      join(repoRoot, ".agents/skills/orchestrate/harnesses/capy.yaml"),
    );
    const custom = mkdtempSync(join(tmpdir(), "aw-custom-bindings-"));
    try {
      writeFileSync(join(custom, "capy.yaml"), readFileSync(join(repoRoot, ".agents/skills/orchestrate/harnesses/capy.yaml")));
      expect(resolveHarnessBindingFile("capy", { dir: custom })).toBe(join(custom, "capy.yaml"));
      expect(loadHarnessBinding("capy", { dir: custom }).id).toBe("capy");
    } finally {
      rmSync(custom, { recursive: true, force: true });
    }
    expect(() => resolveHarnessBindingFile("../capy", { root: repoRoot })).toThrow(/kebab-case/);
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
    expect([...WORKER_STARTS]).toEqual(["tmux", "cli", "thread"]);
    expect([...BRIEF_MODES]).toEqual(["paste", "stdin", "message"]);
    expect([...COLLECT_MODES]).toEqual(["report-file", "stdout"]);
    expect([...HELPER_MODES]).toEqual(["subagent", "registry", "session", "inline"]);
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
    ).toThrow(/cannot be used with worker.start/);
    expect(() =>
      createHarnessBinding({ ...accountBinding, worker: { handles: ["@a"], brief: "message", collect: "report-file", start: "thread" } }),
    ).toThrow(/cannot be used with worker.start/);
    expect(() =>
      createHarnessBinding({ ...accountBinding, worker: { handles: ["@a"], brief: "message", collect: "report-file", model: "m" } }),
    ).toThrow(/unknown field "model"/);
  });

  it("accepts worker.start thread for account bindings and rejects it for session bindings", () => {
    const thread = createHarnessBinding({
      ...accountBinding,
      id: "capy",
      worker: { start: "thread", brief: "message", collect: "report-file" },
    });
    expect(thread.worker).toEqual({ start: "thread", brief: "message", collect: "report-file" });
    expect(() =>
      createHarnessBinding({
        ...accountBinding,
        id: "capy",
        worker: { start: "tmux", brief: "message", collect: "report-file" },
      }),
    ).toThrow(/worker.start must be one of thread/);
    expect(() =>
      createHarnessBinding({
        ...valid,
        worker: { ...valid.worker, start: "thread" },
      }),
    ).toThrow(/worker.start must be one of tmux, cli/);
    expect(() =>
      createHarnessBinding({
        ...accountBinding,
        id: "capy",
        worker: { start: "thread", brief: "paste", collect: "report-file" },
      }),
    ).toThrow(/brief must be "message"/);
    expect(() =>
      createHarnessBinding({
        ...accountBinding,
        id: "capy",
        worker: { start: "thread", brief: "message", collect: "stdout" },
      }),
    ).toThrow(/collect must be "report-file"/);
    expect(() =>
      createHarnessBinding({
        ...accountBinding,
        id: "capy",
        worker: { start: "thread", brief: "message", collect: "report-file", model: "m" },
      }),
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
