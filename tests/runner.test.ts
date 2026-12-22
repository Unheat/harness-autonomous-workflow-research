import { afterEach, describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createBrief, createWorkerReport, type Brief, type WorkerReport } from "../packages/adaptive-workflow/src/report.js";
import { createHarnessBinding, loadHarnessBinding } from "../packages/adaptive-workflow/src/harness-binding.js";
import { loadProfileDirectory, ORCHESTRATE_PROFILES_DIR, type ProfileRegistry } from "../packages/adaptive-workflow/src/profile-registry.js";
import { createFakeAdapter } from "../packages/adaptive-workflow/src/fake-adapter.js";
import { loadOrchestratePlan, parseOrchestratePlan } from "../packages/adaptive-workflow/src/plan.js";
import { runOrchestration } from "../packages/adaptive-workflow/src/runner.js";
import { createTmuxSessionAdapter } from "../packages/adaptive-workflow/src/tmux-adapter.js";
import { composeDispatchMessage } from "../packages/adaptive-workflow/src/dispatch-message.js";
import { TMUX_READY_PROMPT } from "../packages/adaptive-workflow/src/tmux-tui.js";
import type { TmuxExec } from "../packages/adaptive-workflow/src/tmux-exec.js";
import { EventLog } from "../packages/adaptive-workflow/src/events.js";
import { isEvidencePinStale, verifyEvidenceIntegrity } from "../packages/adaptive-workflow/src/evidence.js";
import type { DispatchHandle, WorkerAdapter } from "../packages/adaptive-workflow/src/adapter.js";
import { ValidationError } from "../packages/adaptive-workflow/src/errors.js";

const repoRoot = resolve(import.meta.dir, "..");
const baseCommit = "1".repeat(40);
const profiles: ProfileRegistry = loadProfileDirectory(join(repoRoot, ORCHESTRATE_PROFILES_DIR), {
  relativeTo: repoRoot,
});
const binding = loadHarnessBinding("freebuff", { root: repoRoot });
const oneLanePlan = loadOrchestratePlan(join(repoRoot, "tests/fixtures/orchestrate/one-lane.json"));
const twoLanePlan = loadOrchestratePlan(join(repoRoot, "tests/fixtures/orchestrate/two-lane.json"));

const temps: string[] = [];
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), "aw-runner-"));
  temps.push(dir);
  return dir;
}

function clonePlan(plan: unknown): { goalContract: Record<string, unknown>; taskGraph: Record<string, unknown> & { tasks: Record<string, unknown>[] } } {
  return JSON.parse(JSON.stringify(plan)) as never;
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf8")) as unknown;
}

function workerReport(overrides: Partial<WorkerReport> = {}): WorkerReport {
  return createWorkerReport({
    taskId: "a",
    laneId: "lane-a",
    status: "done",
    summary: "done",
    branch: "lane/lane-a",
    commits: ["abc123"],
    evidenceIds: ["ev-worker-1"],
    deviations: [],
    blockers: [],
    ...overrides,
  });
}

function adapterBrief(overrides: Partial<Brief> = {}): Brief {
  return createBrief({
    runId: "run-adapter",
    laneId: "lane-a",
    taskId: "a",
    objective: "Add greeting helper",
    owns: ["src/greeting.ts"],
    mustNotTouch: ["specs/"],
    baseCommit,
    acceptanceCriteria: ["Greeting works"],
    verificationCommands: ["bun test tests/greeting.test.ts"],
    stopConditions: ["Budget spent"],
    outputFormat: "worker report JSON",
    profile: profiles.pinned("swe-workflow"),
    ...overrides,
  });
}

describe("runner dry-run fixtures", () => {
  it("runs one lane, writes artifacts and stops at merge_queued", async () => {
    const root = tempRoot();
    const adapter = createFakeAdapter();
    const result = await runOrchestration({
      root,
      binding,
      plan: oneLanePlan,
      adapter,
      profiles,
      runId: "run-one",
      now: () => "2026-12-21T00:00:00Z",
    });
    expect(adapter.dispatched).toHaveLength(1);
    const brief = adapter.dispatched[0]!;
    expect(brief.laneId).toBe("lane-a");
    expect(brief.taskId).toBe("a");
    expect(brief.profile).toEqual(profiles.pinned("swe-workflow"));
    expect(brief.stopConditions).toEqual(["Budget spent", "Worker blocked"]);
    expect(result.lanes.a?.state).toBe("merge_queued");
    expect(result.lanes.a?.retries).toBe(0);
    expect(result.events.map((event) => event.type)).toEqual([
      "run.started",
      "goal.approved",
      "lane.scheduled",
      "lane.dispatched",
      "lane.reported",
      "gate.verdict",
      "merge.requested",
      "run.finished",
    ]);
    expect(result.events.map((event) => event.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(result.events.map((event) => event.type)).not.toContain("merge.recorded");
    expect(result.evidence).toHaveLength(1);
    const evidence = result.evidence[0]!;
    expect(evidence.id).toBe("ev-lane-a");
    expect(evidence.pins).toEqual({ head: "fake-a", base: baseCommit });
    expect(verifyEvidenceIntegrity(evidence)).toBe(true);
    expect(isEvidencePinStale(evidence, { head: "fake-a", base: baseCommit }).stale).toBe(false);
    expect(isEvidencePinStale(evidence, { head: "other", base: baseCommit }).stale).toBe(true);
    expect(result.report.items).toEqual([
      {
        outcome: "achieved",
        statement: "Task a (Greeting helper) is accepted and queued for human merge in lane-a",
        evidenceIds: ["ev-lane-a"],
      },
    ]);
    const runDir = join(root, ".workflow/runs/run-one");
    expect(result.runDir).toBe(runDir);
    expect(readJson(join(runDir, "contract.json"))).toEqual(oneLanePlan.goalContract);
    expect(readJson(join(runDir, "report.json"))).toEqual(result.report);
    expect(readJson(join(runDir, "reports/lane-a.json"))).toEqual({
      taskId: "a",
      laneId: "lane-a",
      status: "done",
      summary: "Fake worker completed a",
      branch: "lane/lane-a",
      commits: ["fake-a"],
      evidenceIds: ["fake-evidence-a"],
      deviations: [],
      blockers: [],
    });
    expect(readJson(join(runDir, "evidence/ev-lane-a.json"))).toEqual(evidence);
    const reloaded = EventLog.fromJSONL("run-one", readFileSync(join(runDir, "events.jsonl"), "utf8"));
    expect(reloaded.list()).toEqual(result.events);
    expect(existsSync(join(repoRoot, ".agents/skills/orchestrate/SKILL.md"))).toBe(true);
    expect(existsSync(join(repoRoot, ".agents/skills/orchestrate/worker.md"))).toBe(true);
  });

  it("runs the two-lane fixture in parallel within budget and keeps merge human-only", async () => {
    const root = tempRoot();
    const adapter = createFakeAdapter();
    const result = await runOrchestration({
      root,
      binding,
      plan: twoLanePlan,
      adapter,
      profiles,
      runId: "run-two",
      now: () => "2026-12-21T00:00:00Z",
    });
    expect(adapter.dispatched.map((brief) => brief.taskId).sort()).toEqual(["a", "b"]);
    expect(adapter.dispatched.map((brief) => brief.profile.name).sort()).toEqual(["direct", "swe-workflow"]);
    expect(result.lanes.a?.state).toBe("merge_queued");
    expect(result.lanes.b?.state).toBe("merge_queued");
    expect(result.report.items.map((item) => item.outcome)).toEqual(["achieved", "achieved"]);
    expect(result.report.items.map((item) => item.evidenceIds)).toEqual([["ev-lane-a"], ["ev-lane-b"]]);
    expect(result.evidence.map((record) => record.id)).toEqual(["ev-lane-a", "ev-lane-b"]);
    const types = result.events.map((event) => event.type);
    expect(types.filter((type) => type === "merge.requested")).toHaveLength(2);
    expect(types).not.toContain("merge.recorded");
    expect(types.lastIndexOf("lane.dispatched")).toBeLessThan(types.indexOf("lane.reported"));
    const runDir = join(root, ".workflow/runs/run-two");
    expect(existsSync(join(runDir, "reports/lane-a.json"))).toBe(true);
    expect(existsSync(join(runDir, "reports/lane-b.json"))).toBe(true);
    expect(existsSync(join(runDir, "evidence/ev-lane-b.json"))).toBe(true);
  });

  it("serializes lanes above a concurrency budget of one", async () => {
    const root = tempRoot();
    const plan = clonePlan(twoLanePlan);
    plan.taskGraph.concurrencyBudget = 1;
    const adapter = createFakeAdapter();
    const result = await runOrchestration({
      root,
      binding,
      plan: parseOrchestratePlan(plan),
      adapter,
      profiles,
      runId: "run-budget",
    });
    expect(adapter.dispatched).toHaveLength(2);
    const scheduled = result.events.filter((event) => event.type === "lane.scheduled");
    const reported = result.events.filter((event) => event.type === "lane.reported");
    expect(reported[0]!.seq).toBeLessThan(scheduled[1]!.seq);
  });

  it("never dispatches an invalid graph", async () => {
    const cycle = clonePlan(twoLanePlan);
    cycle.taskGraph.tasks[0]!.dependsOn = ["b"];
    cycle.taskGraph.tasks[1]!.dependsOn = ["a"];
    const adapter = createFakeAdapter();
    const root = tempRoot();
    await expect(
      runOrchestration({ root, binding, plan: parseOrchestratePlan(cycle), adapter, profiles, runId: "bad-cycle" }),
    ).rejects.toThrow(/cycle/);
    expect(adapter.dispatched).toHaveLength(0);
    expect(existsSync(join(root, ".workflow"))).toBe(false);
    const mismatch = clonePlan(twoLanePlan);
    mismatch.taskGraph.tasks[1]!.profile = "swe-workflow";
    await expect(
      runOrchestration({ root, binding, plan: parseOrchestratePlan(mismatch), adapter, profiles, runId: "bad-kind" }),
    ).rejects.toThrow(/does not serve kind "docs"/);
    expect(adapter.dispatched).toHaveLength(0);
    expect(existsSync(join(root, ".workflow"))).toBe(false);
    const outside = clonePlan(oneLanePlan);
    outside.taskGraph.tasks[0]!.owns = ["other/file.ts"];
    await expect(
      runOrchestration({ root, binding, plan: parseOrchestratePlan(outside), adapter, profiles, runId: "bad-lease" }),
    ).rejects.toThrow(/outside goal contract allowedPaths/);
    expect(adapter.dispatched).toHaveLength(0);
    expect(existsSync(join(root, ".workflow"))).toBe(false);
  });

  it("rejects a draft, tampered or mismatched goal contract before dispatch", async () => {
    const root = tempRoot();
    const adapter = createFakeAdapter();
    const draft = clonePlan(oneLanePlan);
    delete draft.goalContract.approval;
    await expect(
      runOrchestration({ root, binding, plan: parseOrchestratePlan(draft), adapter, profiles, runId: "draft" }),
    ).rejects.toThrow(/draft; human approval is required/);
    const tampered = clonePlan(oneLanePlan);
    tampered.goalContract.goal = "Rewrite the goal after approval";
    await expect(
      runOrchestration({ root, binding, plan: parseOrchestratePlan(tampered), adapter, profiles, runId: "tampered" }),
    ).rejects.toThrow(/integrity check/);
    const noHuman = clonePlan(oneLanePlan);
    (noHuman.goalContract.approval as Record<string, unknown>).approvedBy = " ";
    await expect(
      runOrchestration({ root, binding, plan: parseOrchestratePlan(noHuman), adapter, profiles, runId: "no-human" }),
    ).rejects.toThrow(/recorded human approval/);
    const mismatch = clonePlan(oneLanePlan);
    mismatch.taskGraph.goalContractHash = "0".repeat(64);
    await expect(
      runOrchestration({ root, binding, plan: parseOrchestratePlan(mismatch), adapter, profiles, runId: "hash" }),
    ).rejects.toThrow(/does not match the approved goal contract/);
    expect(adapter.dispatched).toHaveLength(0);
    expect(existsSync(join(root, ".workflow"))).toBe(false);
  });

  it("escalates blocked reports and adapter failures without requesting a merge", async () => {
    const root = tempRoot();
    const blocked = createFakeAdapter({
      reports: {
        a: { status: "blocked", summary: "cannot proceed", blockers: ["Missing API key"] },
      },
    });
    const result = await runOrchestration({
      root,
      binding,
      plan: oneLanePlan,
      adapter: blocked,
      profiles,
      runId: "run-blocked",
    });
    expect(result.lanes.a?.state).toBe("awaiting_human");
    expect(result.lanes.a?.escalation?.question).toContain("Missing API key");
    expect(result.evidence).toHaveLength(0);
    expect(result.report.items[0]?.outcome).toBe("remaining");
    const types = result.events.map((event) => event.type);
    expect(types).toContain("lane.escalated");
    expect(types).not.toContain("merge.requested");
    expect(existsSync(join(root, ".workflow/runs/run-blocked/reports/lane-a.json"))).toBe(true);

    const failing: WorkerAdapter = {
      transport: "session",
      async dispatch(brief: Brief): Promise<DispatchHandle> {
        return { transport: "session", laneId: brief.laneId, sessionId: "session-x" };
      },
      async collect(): Promise<WorkerReport> {
        throw new ValidationError("INVALID_STATE", "worker session timed out waiting for report");
      },
    };
    const failed = await runOrchestration({
      root: tempRoot(),
      binding,
      plan: oneLanePlan,
      adapter: failing,
      profiles,
      runId: "run-timeout",
    });
    expect(failed.lanes.a?.state).toBe("awaiting_human");
    expect(failed.lanes.a?.escalation?.question).toContain("timed out");
    expect(failed.events.map((event) => event.type)).toContain("lane.escalated");
    expect(failed.evidence).toHaveLength(0);

    const noEvidence = createFakeAdapter({ reports: { a: { evidenceIds: [] } } });
    const hollow = await runOrchestration({
      root: tempRoot(),
      binding,
      plan: oneLanePlan,
      adapter: noEvidence,
      profiles,
      runId: "run-no-evidence",
    });
    expect(hollow.lanes.a?.state).toBe("awaiting_human");
    expect(hollow.lanes.a?.escalation?.question).toContain("without commits or evidence");
    expect(hollow.evidence).toHaveLength(0);
    expect(hollow.report.items[0]?.outcome).toBe("remaining");
    expect(hollow.events.map((event) => event.type)).not.toContain("merge.requested");
  });
});

interface FakeSession {
  screen: "chat" | "model" | "reasoning";
  selectedModel: number;
  selectedEffort: number;
  currentModel: number;
  savedEffort: number;
  pendingCommand?: string;
  pasted: string[];
  submitted: string[];
  cwd: string;
}

function createFakeTmux() {
  const models = ["Old Model", "DeepSeek V4.1 Flash Fast", "Other Model"];
  const efforts = ["Instant", "Balanced (default)", "High", "Max"];
  const sessions = new Map<string, FakeSession>();
  const buffers = new Map<string, string>();
  const calls: string[][] = [];
  const killed: string[] = [];

  const valueAfter = (args: readonly string[], flag: string): string | undefined => {
    const index = args.indexOf(flag);
    return index === -1 ? undefined : args[index + 1];
  };

  const render = (state: FakeSession): string => {
    if (state.screen === "model") {
      const options = models
        .map((model, index) => `${index === state.selectedModel ? "│ › " : "│   "}${model} │`)
        .join("\n");
      return `Choose model\n↑↓ choose model · Tab reasoning · Enter select · Esc cancel\n${options}`;
    }
    if (state.screen === "reasoning") {
      const options = efforts
        .map((effort, index) => `${index === state.selectedEffort ? "› " : "  "}${effort}`)
        .join("\n");
      return `${models[state.selectedModel]} • Reasoning\n↑↓ choose · Enter save · Esc back\n${options}`;
    }
    const effort = efforts[state.savedEffort]!.split(" ")[0];
    return ` ${models[state.currentModel]} • ${effort} · ${state.cwd} · /model to change · Chat: New chat\n${TMUX_READY_PROMPT}`;
  };

  const handleKey = (state: FakeSession, key: string): void => {
    if (state.screen === "chat") {
      if (key !== "Enter") return;
      if (state.pendingCommand === "/model") {
        state.pendingCommand = undefined;
        state.screen = "model";
        state.selectedModel = state.currentModel;
      } else if (state.pasted.length > 0) {
        state.submitted.push(state.pasted[state.pasted.length - 1]!);
      }
      return;
    }
    if (state.screen === "model") {
      if (key === "Down") state.selectedModel = (state.selectedModel + 1) % models.length;
      else if (key === "Up") state.selectedModel = (state.selectedModel + models.length - 1) % models.length;
      else if (key === "Tab") {
        state.screen = "reasoning";
        state.selectedEffort = state.savedEffort;
      } else if (key === "Enter") {
        state.currentModel = state.selectedModel;
        state.screen = "chat";
      }
      return;
    }
    if (key === "Down") state.selectedEffort = (state.selectedEffort + 1) % efforts.length;
    else if (key === "Up") state.selectedEffort = (state.selectedEffort + efforts.length - 1) % efforts.length;
    else if (key === "Enter") {
      state.savedEffort = state.selectedEffort;
      state.screen = "model";
    } else if (key === "Escape") {
      state.screen = "model";
    }
  };

  const exec: TmuxExec = (args) => {
    calls.push([...args]);
    const command = args[2];
    const rest = args.slice(3);
    if (command === "new-session") {
      const name = valueAfter(rest, "-s")!;
      const cwd = valueAfter(rest, "-c") ?? "";
      sessions.set(name, {
        screen: "chat",
        selectedModel: 0,
        selectedEffort: 0,
        currentModel: 0,
        savedEffort: 0,
        pasted: [],
        submitted: [],
        cwd,
      });
      return "";
    }
    if (command === "capture-pane") {
      const state = sessions.get(valueAfter(rest, "-t") ?? "");
      if (!state) throw new ValidationError("INVALID_STATE", "fake tmux: no such session");
      return `${render(state)}\n`;
    }
    if (command === "send-keys") {
      const state = sessions.get(valueAfter(rest, "-t") ?? "");
      if (!state) throw new ValidationError("INVALID_STATE", "fake tmux: no such session");
      const targetIndex = rest.indexOf("-t");
      const keys = rest.slice(targetIndex + 2);
      if (keys[0] === "-l") {
        const text = keys[1] ?? "";
        if (state.screen === "chat" && text === "/model") state.pendingCommand = text;
      } else {
        for (const key of keys) handleKey(state, key);
      }
      return "";
    }
    if (command === "load-buffer") {
      const buffer = valueAfter(rest, "-b")!;
      const file = rest[rest.length - 1]!;
      buffers.set(buffer, readFileSync(file, "utf8"));
      return "";
    }
    if (command === "paste-buffer") {
      const buffer = valueAfter(rest, "-b")!;
      const state = sessions.get(valueAfter(rest, "-t") ?? "");
      if (!state) throw new ValidationError("INVALID_STATE", "fake tmux: no such session");
      state.pasted.push(buffers.get(buffer) ?? "");
      return "";
    }
    if (command === "kill-session") {
      const name = valueAfter(rest, "-t")!;
      killed.push(name);
      sessions.delete(name);
      return "";
    }
    throw new ValidationError("INVALID_STATE", `fake tmux: unexpected command ${String(command)}`);
  };

  return { exec, calls, killed, sessions };
}

describe("tmux session adapter", () => {
  it("starts an isolated session from the binding, sets model/effort, pastes and collects", async () => {
    const root = tempRoot();
    const fake = createFakeTmux();
    const adapter = createTmuxSessionAdapter({
      binding,
      root,
      exec: fake.exec,
      sleep: async () => {},
      now: () => 0,
    });
    expect(adapter.transport).toBe("session");
    const brief = adapterBrief();
    const handle = await adapter.dispatch(brief);
    expect(handle.sessionId).toStartWith("fb-lane-a-");
    const newSession = fake.calls[0]!;
    expect(newSession).toEqual([
      "-L",
      "fb-orch",
      "new-session",
      "-d",
      "-s",
      handle.sessionId,
      "-x",
      "140",
      "-y",
      "45",
      "-c",
      root,
      "freebuff --trust-agents",
    ]);
    const state = fake.sessions.get(handle.sessionId)!;
    expect(state.screen).toBe("chat");
    expect(state.currentModel).toBe(1);
    expect(state.savedEffort).toBe(3);
    expect(fake.calls.some((args) => args.includes("/model"))).toBe(true);
    expect(fake.calls.some((args) => args[2] === "send-keys" && args.includes("Tab"))).toBe(true);
    expect(fake.calls.some((args) => args[2] === "send-keys" && args.includes("Down"))).toBe(true);
    expect(fake.calls.some((args) => args[2] === "load-buffer")).toBe(true);
    expect(fake.calls.some((args) => args[2] === "paste-buffer")).toBe(true);
    const dispatchPath = join(root, ".workflow/runs/run-adapter/dispatches/lane-a.md");
    const expectedMessage = composeDispatchMessage({
      workerPromptPath: ".agents/skills/orchestrate/worker.md",
      brief,
      helpersMode: "subagent",
      reportPath: ".workflow/runs/run-adapter/reports/lane-a.json",
    });
    expect(readFileSync(dispatchPath, "utf8")).toBe(expectedMessage);
    expect(expectedMessage).toContain("Read and follow this worker prompt first: .agents/skills/orchestrate/worker.md");
    expect(expectedMessage).toContain("Helpers mode: subagent");
    expect(expectedMessage).toContain("Write your worker report JSON to: .workflow/runs/run-adapter/reports/lane-a.json");
    expect(expectedMessage).toContain(`Pinned profile: ${brief.profile.name} (${brief.profile.file}) sha256=${brief.profile.hash}`);
    expect(expectedMessage).toContain('"taskId": "a"');
    expect(state.pasted).toEqual([expectedMessage]);
    expect(state.submitted).toEqual([expectedMessage]);

    const reportPath = join(root, ".workflow/runs/run-adapter/reports/lane-a.json");
    mkdirSync(join(root, ".workflow/runs/run-adapter/reports"), { recursive: true });
    writeFileSync(reportPath, JSON.stringify(workerReport()));
    const report = await adapter.collect(handle);
    expect(report).toMatchObject({ taskId: "a", laneId: "lane-a", status: "done", commits: ["abc123"] });
    expect(fake.killed).toContain(handle.sessionId);
    await expect(adapter.collect(handle)).rejects.toThrow(/unknown worker session/);
  });

  it("waits for a complete valid report file and validates the handle", async () => {
    const root = tempRoot();
    const fake = createFakeTmux();
    const reportPath = join(root, ".workflow/runs/run-adapter/reports/lane-a.json");
    let writeReport = false;
    const adapter = createTmuxSessionAdapter({
      binding,
      root,
      exec: fake.exec,
      sleep: async () => {
        if (writeReport) writeFileSync(reportPath, JSON.stringify(workerReport()));
      },
      now: () => 0,
    });
    const brief = adapterBrief();
    const handle = await adapter.dispatch(brief);
    mkdirSync(join(root, ".workflow/runs/run-adapter/reports"), { recursive: true });
    writeFileSync(reportPath, "{partial");
    writeReport = true;
    const report = await adapter.collect(handle);
    expect(report.status).toBe("done");
    expect(fake.killed).toContain(handle.sessionId);
    const other = createTmuxSessionAdapter({ binding, root: tempRoot(), exec: fake.exec, sleep: async () => {} });
    await expect(
      other.collect({ transport: "session", laneId: "lane-a", sessionId: "missing" }),
    ).rejects.toThrow(/unknown worker session/);
  });

  it("times out, stops the session and rejects an invalid report shape", async () => {
    const root = tempRoot();
    const fake = createFakeTmux();
    let clock = 0;
    let fastForward = false;
    const adapter = createTmuxSessionAdapter({
      binding: createHarnessBinding({ ...binding, timeoutMinutes: 1 }),
      root,
      exec: fake.exec,
      sleep: async (ms) => {
        clock += fastForward ? 60_000 : ms;
      },
      now: () => clock,
    });
    const handle = await adapter.dispatch(adapterBrief());
    fastForward = true;
    await expect(adapter.collect(handle)).rejects.toThrow(/timed out waiting for report/);
    expect(fake.killed).toContain(handle.sessionId);

    const second = createFakeTmux();
    const root2 = tempRoot();
    const adapter2 = createTmuxSessionAdapter({ binding, root: root2, exec: second.exec, sleep: async () => {}, now: () => 0 });
    const handle2 = await adapter2.dispatch(adapterBrief());
    const reportPath = join(root2, ".workflow/runs/run-adapter/reports/lane-a.json");
    mkdirSync(join(root2, ".workflow/runs/run-adapter/reports"), { recursive: true });
    writeFileSync(reportPath, JSON.stringify({ taskId: "a", laneId: "lane-a", status: "blocked", blockers: [] }));
    await expect(adapter2.collect(handle2)).rejects.toThrow(/blocker/);
    expect(second.killed).toContain(handle2.sessionId);
  });

  it("validates adapter binding requirements and cleans up on startup failure", async () => {
    const root = tempRoot();
    const cliBinding = createHarnessBinding({
      ...binding,
      id: "codex",
      worker: { start: "cli", command: "codex exec", brief: "stdin", collect: "stdout" },
    });
    expect(() => createTmuxSessionAdapter({ binding: cliBinding, root })).toThrow(/worker.start "tmux"/);
    const accountBinding = createHarnessBinding({
      id: "muse",
      transport: "account",
      orchestrator: { where: "account", handle: "@lead" },
      worker: { handles: ["@a"], brief: "message", collect: "report-file" },
      helpers: { mode: "registry" },
      timeoutMinutes: 10,
    });
    expect(() => createTmuxSessionAdapter({ binding: accountBinding, root })).toThrow(/transport "session"/);
    const killed: string[][] = [];
    const stuckExec: TmuxExec = (args) => {
      if (args[2] === "capture-pane") return "";
      if (args[2] === "kill-session") killed.push([...args]);
      return "";
    };
    let clock = 0;
    const adapter = createTmuxSessionAdapter({
      binding: createHarnessBinding({ ...binding, timeoutMinutes: 1 }),
      root,
      exec: stuckExec,
      sleep: async () => {
        clock += 60_000;
      },
      now: () => clock,
      readyTimeoutMs: 1,
    });
    await expect(adapter.dispatch(adapterBrief())).rejects.toThrow(new RegExp(TMUX_READY_PROMPT.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    expect(killed).toHaveLength(1);
    expect(killed[0]).toContain("-L");
    expect(killed[0]).toContain("fb-orch");
  });
});

describe("orchestrate CLI dry run", () => {
  it("runs a fixture with --harness, --plan and --dry-run into the workspace run dir", () => {
    const root = tempRoot();
    mkdirSync(join(root, ".agents/skills/orchestrate"), { recursive: true });
    cpSync(join(repoRoot, ".agents/skills/orchestrate"), join(root, ".agents/skills/orchestrate"), { recursive: true });
    const planPath = join(root, "one-lane.json");
    writeFileSync(planPath, readFileSync(join(repoRoot, "tests/fixtures/orchestrate/one-lane.json")));
    const result = spawnSync(
      process.execPath,
      [join(repoRoot, ".agent/scripts/orchestrate.ts"), "--harness", "freebuff", "--plan", planPath, "--dry-run"],
      { cwd: root, encoding: "utf8" },
    );
    expect(result.status).toBe(0);
    expect(result.stderr).toBe("");
    const output = JSON.parse(result.stdout) as { runId: string; runDir: string; events: number; evidence: string[] };
    expect(output.events).toBe(8);
    expect(output.evidence).toEqual(["ev-lane-a"]);
    expect(realpathSync(output.runDir)).toBe(join(realpathSync(root), ".workflow/runs", output.runId));
    expect(existsSync(join(output.runDir, "report.json"))).toBe(true);
    expect(existsSync(join(output.runDir, "events.jsonl"))).toBe(true);
    expect(existsSync(join(output.runDir, "evidence/ev-lane-a.json"))).toBe(true);
    const missing = spawnSync(
      process.execPath,
      [join(repoRoot, ".agent/scripts/orchestrate.ts"), "--harness", "missing", "--plan", planPath, "--dry-run"],
      { cwd: root, encoding: "utf8" },
    );
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain("not found");
    const help = spawnSync(process.execPath, [join(repoRoot, ".agent/scripts/orchestrate.ts"), "--help"], {
      cwd: root,
      encoding: "utf8",
    });
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("--harness <id>");
  });
});
