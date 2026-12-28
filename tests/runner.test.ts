import { afterEach, describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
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

function installProfiles(root: string): void {
  cpSync(join(repoRoot, ".agents/skills/orchestrate/profiles"), join(root, ".agents/skills/orchestrate/profiles"), {
    recursive: true,
  });
}

function installHelperSkill(root: string, helper = "judge-plan"): void {
  mkdirSync(join(root, ".agents/skills", helper), { recursive: true });
  writeFileSync(join(root, ".agents/skills", helper, "SKILL.md"), `# ${helper}\n`);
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
    expect(result.events[0]?.data).toMatchObject({
      harnessId: "freebuff",
      bindingFile: ".agents/skills/orchestrate/harnesses/freebuff.yaml",
      transport: "session",
    });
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

  it("keeps a task blocked when it depends on two unmerged lanes", async () => {
    const root = tempRoot();
    const plan = clonePlan(twoLanePlan);
    plan.taskGraph.tasks.push({
      id: "c",
      kind: "docs",
      profile: "direct",
      title: "Greeting integration notes",
      objective: "Document the combined greeting flow",
      dependsOn: ["a", "b"],
      owns: ["docs/integration.md"],
      mustNotTouch: ["specs/"],
      acceptanceCriteria: ["Integration notes cover both lanes"],
      verificationCommands: ["test -f docs/integration.md"],
      stopCondition: "Budget spent",
      doneCondition: "Integration notes exist",
      baseCommit: "1".repeat(40),
    });
    const adapter = createFakeAdapter();
    const result = await runOrchestration({
      root,
      binding,
      plan: parseOrchestratePlan(plan),
      adapter,
      profiles,
      runId: "run-two-parents",
    });
    expect(adapter.dispatched.map((brief) => brief.taskId).sort()).toEqual(["a", "b"]);
    expect(result.lanes.c?.state).toBe("blocked");
    expect(result.report.items.find((item) => item.statement.includes("Task c"))?.statement).toContain(
      "waits on unmerged dependencies: a, b",
    );
    expect(result.events.filter((event) => event.type === "merge.requested")).toHaveLength(2);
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

  it("records a caller-supplied binding file path in run.started", async () => {
    const root = tempRoot();
    const result = await runOrchestration({
      root,
      binding,
      plan: oneLanePlan,
      adapter: createFakeAdapter(),
      profiles,
      runId: "run-binding-file",
      bindingFile: "custom/freebuff.yaml",
    });
    expect(result.events[0]?.data.bindingFile).toBe("custom/freebuff.yaml");
    expect(result.events[0]?.data.harnessId).toBe("freebuff");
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

describe("runner lane workspaces", () => {
  it("prepares one workspace per lane and passes branch and worktreePath in the brief", async () => {
    const root = tempRoot();
    const inputs: unknown[] = [];
    const adapter = createFakeAdapter({ reports: { a: { branch: "workflow/run-ws/lane-a" } } });
    const result = await runOrchestration({
      root,
      binding,
      plan: oneLanePlan,
      adapter,
      profiles,
      runId: "run-ws",
      prepareWorkspace: (input) => {
        inputs.push(input);
        return { path: "/tmp/worktrees/lane-a", branch: "workflow/run-ws/lane-a" };
      },
    });
    expect(inputs).toEqual([{ root, runId: "run-ws", laneId: "lane-a", baseCommit }]);
    expect(adapter.dispatched[0]?.worktreePath).toBe("/tmp/worktrees/lane-a");
    expect(adapter.dispatched[0]?.branch).toBe("workflow/run-ws/lane-a");
    expect(result.lanes.a?.state).toBe("merge_queued");
    expect(result.events.find((event) => event.type === "lane.dispatched")?.data).toMatchObject({
      branch: "workflow/run-ws/lane-a",
      worktreePath: "/tmp/worktrees/lane-a",
    });
  });

  it("escalates on a branch mismatch or workspace setup failure without merging", async () => {
    const root = tempRoot();
    const mismatch = createFakeAdapter({ reports: { a: { branch: "lane/wrong" } } });
    const wrong = await runOrchestration({
      root,
      binding,
      plan: oneLanePlan,
      adapter: mismatch,
      profiles,
      runId: "run-mismatch",
      prepareWorkspace: () => ({ path: "/tmp/wt", branch: "workflow/run-mismatch/lane-a" }),
    });
    expect(wrong.lanes.a?.state).toBe("awaiting_human");
    expect(wrong.lanes.a?.escalation?.question).toContain("branch");
    expect(wrong.evidence).toHaveLength(0);
    expect(wrong.events.map((event) => event.type)).not.toContain("merge.requested");

    const failed = createFakeAdapter();
    const setupError = await runOrchestration({
      root: tempRoot(),
      binding,
      plan: oneLanePlan,
      adapter: failed,
      profiles,
      runId: "run-ws-fail",
      prepareWorkspace: () => {
        throw new ValidationError("INVALID_STATE", "git worktree add failed");
      },
    });
    expect(failed.dispatched).toHaveLength(0);
    expect(setupError.lanes.a?.state).toBe("awaiting_human");
    expect(setupError.lanes.a?.escalation?.question).toContain("Worktree setup failed");
    expect(setupError.events.map((event) => event.type)).not.toContain("lane.dispatched");
  });
});

interface FakeSession {
  name: string;
  screen: "chat" | "model" | "reasoning";
  selectedModel: number;
  selectedEffort: number;
  currentModel: number;
  savedEffort: number;
  pendingCommand?: string;
  pasted: string[];
  submitted: string[];
  cwd: string;
  released: boolean;
}

function createFakeTmux(options: { releaseOnSubmitTimes?: number; onSubmit?: (session: string, message: string) => void } = {}) {
  const models = ["Old Model", "DeepSeek V4.1 Flash Fast", "Other Model"];
  const efforts = ["Instant", "Balanced (default)", "High", "Max"];
  const sessions = new Map<string, FakeSession>();
  const buffers = new Map<string, string>();
  const calls: string[][] = [];
  const killed: string[] = [];
  let releasesLeft = options.releaseOnSubmitTimes ?? 0;

  const valueAfter = (args: readonly string[], flag: string): string | undefined => {
    const index = args.indexOf(flag);
    return index === -1 ? undefined : args[index + 1];
  };

  const render = (state: FakeSession): string => {
    if (state.released) {
      return "This session was released. Choose a model to start a new session.\nEnter: retry  Esc: back to draft\n";
    }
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

  const submit = (state: FakeSession): void => {
    if (state.pasted.length === 0) return;
    const message = state.pasted[state.pasted.length - 1]!;
    state.submitted.push(message);
    options.onSubmit?.(state.name, message);
  };

  const handleKey = (state: FakeSession, key: string): void => {
    if (state.released) {
      if (key === "Escape") {
        state.released = false;
      } else if (key === "Enter") {
        state.released = false;
        submit(state);
      }
      return;
    }
    if (state.screen === "chat") {
      if (key !== "Enter") return;
      if (state.pendingCommand === "/model") {
        state.pendingCommand = undefined;
        state.screen = "model";
        state.selectedModel = state.currentModel;
      } else {
        submit(state);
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
        name,
        screen: "chat",
        selectedModel: 0,
        selectedEffort: 0,
        currentModel: 0,
        savedEffort: 0,
        pasted: [],
        submitted: [],
        cwd,
        released: false,
      });
      return "";
    }
    if (command === "has-session") {
      const target = (valueAfter(rest, "-t") ?? "").replace(/^=/, "");
      if (!sessions.has(target)) throw new ValidationError("INVALID_STATE", "fake tmux: no such session");
      return "";
    }
    if (command === "set-window-option") {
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
        for (const key of keys) {
          const isSubmit =
            key === "Enter" &&
            state.screen === "chat" &&
            !state.released &&
            state.pendingCommand === undefined &&
            state.pasted.length > 0;
          if (isSubmit && releasesLeft > 0) {
            releasesLeft -= 1;
            state.released = true;
            continue;
          }
          handleKey(state, key);
        }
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
    expect(fake.calls.slice(1, 3)).toEqual([
      ["-L", "fb-orch", "set-window-option", "-t", handle.sessionId, "automatic-rename", "off"],
      ["-L", "fb-orch", "set-window-option", "-t", handle.sessionId, "allow-rename", "off"],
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
    const workerPromptAbs = join(root, ".agents/skills/orchestrate/worker.md");
    const reportAbsPath = join(root, ".workflow/runs/run-adapter/reports/lane-a.json");
    const helperRequestsDir = join(root, ".workflow/runs/run-adapter/helpers/lane-a/requests");
    const helperResultsDir = join(root, ".workflow/runs/run-adapter/helpers/lane-a/results");
    const expectedMessage = composeDispatchMessage({
      workerPromptPath: workerPromptAbs,
      brief,
      helpersMode: "session",
      reportPath: reportAbsPath,
      helperExchange: { requestsDir: helperRequestsDir, resultsDir: helperResultsDir },
    });
    expect(readFileSync(dispatchPath, "utf8")).toBe(expectedMessage);
    expect(expectedMessage).toContain(`Read and follow this worker prompt first: ${workerPromptAbs}`);
    expect(expectedMessage).toContain("Helpers mode: session");
    expect(expectedMessage).toContain(`Helper requests dir: ${helperRequestsDir}`);
    expect(expectedMessage).toContain(`Helper results dir: ${helperResultsDir}`);
    expect(expectedMessage).toContain(`Write your worker report JSON to: ${reportAbsPath}`);
    expect(expectedMessage).toContain(`Pinned profile: ${brief.profile.name} (${brief.profile.file}) sha256=${brief.profile.hash}`);
    expect(expectedMessage).toContain('"taskId": "a"');
    expect(fake.calls.some((args) => args[2] === "has-session" && args.includes(`=${handle.sessionId}`))).toBe(true);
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

  it("recovers when Freebuff reports a released session after submit", async () => {
    const root = tempRoot();
    const fake = createFakeTmux({ releaseOnSubmitTimes: 1 });
    const adapter = createTmuxSessionAdapter({
      binding,
      root,
      exec: fake.exec,
      sleep: async () => {},
      now: () => 0,
    });
    const handle = await adapter.dispatch(adapterBrief());
    const state = fake.sessions.get(handle.sessionId)!;
    expect(state.released).toBe(false);
    expect(state.pasted).toHaveLength(1);
    expect(state.submitted).toHaveLength(1);
    const dispatchPath = join(root, ".workflow/runs/run-adapter/dispatches/lane-a.md");
    expect(state.submitted[0]).toBe(readFileSync(dispatchPath, "utf8"));
    expect(fake.calls.some((args) => args[2] === "send-keys" && args.includes("Escape"))).toBe(true);
  });

  it("stops with a clear error when the released-session modal persists", async () => {
    const root = tempRoot();
    const fake = createFakeTmux({ releaseOnSubmitTimes: 3 });
    const adapter = createTmuxSessionAdapter({
      binding,
      root,
      exec: fake.exec,
      sleep: async () => {},
      now: () => 0,
    });
    await expect(adapter.dispatch(adapterBrief())).rejects.toThrow(/still shows released session/);
    expect(fake.killed).toHaveLength(1);
    expect(fake.sessions.size).toBe(0);
  });

  it("starts the worker in the lane worktree and sends absolute paths", async () => {
    const root = tempRoot();
    const worktree = join(root, ".workflow/worktrees/run-adapter/lane-a");
    mkdirSync(worktree, { recursive: true });
    const fake = createFakeTmux();
    const adapter = createTmuxSessionAdapter({
      binding,
      root,
      exec: fake.exec,
      sleep: async () => {},
      now: () => 0,
    });
    const brief = adapterBrief({
      branch: "workflow/run-adapter/lane-a",
      worktreePath: worktree,
    });
    const handle = await adapter.dispatch(brief);
    const newSession = fake.calls[0]!;
    expect(newSession[newSession.indexOf("-c") + 1]).toBe(worktree);
    expect(fake.sessions.get(handle.sessionId)!.cwd).toBe(worktree);
    const message = readFileSync(
      join(root, ".workflow/runs/run-adapter/dispatches/lane-a.md"),
      "utf8",
    );
    expect(message).toContain(`Worktree: ${worktree}`);
    expect(message).toContain("Branch: workflow/run-adapter/lane-a");
    expect(message).toContain(
      `Read and follow this worker prompt first: ${join(root, ".agents/skills/orchestrate/worker.md")}`,
    );
    expect(message).toContain(
      `Write your worker report JSON to: ${join(root, ".workflow/runs/run-adapter/reports/lane-a.json")}`,
    );
  });

  it("stops before sending input when the tmux session does not exist", async () => {
    const root = tempRoot();
    const fake = createFakeTmux();
    const exec: TmuxExec = (args) => {
      if (args[2] === "has-session") {
        throw new ValidationError("INVALID_STATE", "fake tmux: no such session");
      }
      return fake.exec(args);
    };
    const adapter = createTmuxSessionAdapter({
      binding,
      root,
      exec,
      sleep: async () => {},
      now: () => 0,
    });
    await expect(adapter.dispatch(adapterBrief())).rejects.toThrow(/does not exist/);
    expect(fake.killed).toHaveLength(1);
    expect(fake.sessions.size).toBe(0);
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

  it("runs a fresh helper session from a worker request and writes the verdict back", async () => {
    const root = tempRoot();
    installProfiles(root);
    installHelperSkill(root);
    const worktree = join(root, ".workflow/worktrees/run-adapter/lane-a");
    mkdirSync(worktree, { recursive: true });
    const runDir = join(root, ".workflow/runs/run-adapter");
    const requestsDir = join(runDir, "helpers/lane-a/requests");
    const resultsDir = join(runDir, "helpers/lane-a/results");
    const verdictsDir = join(runDir, "helpers/lane-a/verdicts");
    const reportPath = join(runDir, "reports/lane-a.json");
    const resultPath = join(resultsDir, "1-judge-plan.json");
    const verdictPath = join(verdictsDir, "1-judge-plan.raw");
    const helperMessages: string[] = [];
    let reportWritten = false;
    let workerSessionId = "";
    const fake = createFakeTmux({
      onSubmit: (session, message) => {
        if (session.includes("-h-")) {
          helperMessages.push(message);
          writeFileSync(
            verdictPath,
            JSON.stringify({ item: "lane-a", checks: [], verdict: "accept", feedback: "" }),
          );
        } else {
          writeFileSync(
            join(requestsDir, "1-judge-plan.json"),
            JSON.stringify({ helper: "judge-plan", prompt: "Review plan at .workflow/plan.md" }),
          );
        }
      },
    });
    const adapter = createTmuxSessionAdapter({
      binding,
      root,
      exec: fake.exec,
      now: () => 0,
      sleep: async () => {
        if (
          !reportWritten &&
          helperMessages.length > 0 &&
          existsSync(resultPath) &&
          fake.sessions.size === 1 &&
          fake.sessions.has(workerSessionId)
        ) {
          reportWritten = true;
          writeFileSync(reportPath, JSON.stringify(workerReport()));
        }
      },
    });
    const brief = adapterBrief({ branch: "workflow/run-adapter/lane-a", worktreePath: worktree });
    const handle = await adapter.dispatch(brief);
    workerSessionId = handle.sessionId;
    expect(helperMessages).toHaveLength(0);
    const report = await adapter.collect(handle);
    expect(report.status).toBe("done");
    expect(helperMessages).toHaveLength(1);
    const helperSession = fake.killed.find((name) => name.includes("-h-"));
    expect(helperSession).toBeDefined();
    expect(helperSession).toEndWith("-h-1");
    const helperNew = fake.calls.find((args) => args[2] === "new-session" && args.includes(helperSession!));
    expect(helperNew).toBeDefined();
    expect(helperNew![helperNew!.indexOf("-c") + 1]).toBe(worktree);
    const helperMessage = helperMessages[0]!;
    expect(helperMessage).toContain("You are a read-only helper: judge-plan.");
    expect(helperMessage).toContain(join(root, ".agents/skills/judge-plan/SKILL.md"));
    expect(helperMessage).toContain(verdictPath);
    expect(helperMessage).toContain("Review plan at .workflow/plan.md");
    expect(helperMessage).toContain('"taskId": "a"');
    expect(existsSync(join(runDir, "helpers/lane-a/dispatches/1-judge-plan.md"))).toBe(true);
    const workerMessage = readFileSync(join(runDir, "dispatches/lane-a.md"), "utf8");
    expect(workerMessage).toContain(`Helper requests dir: ${requestsDir}`);
    expect(workerMessage).toContain(`Helper results dir: ${resultsDir}`);
    expect(fake.killed).toContain(helperSession!);
    expect(fake.killed).toContain(handle.sessionId);
    expect(JSON.parse(readFileSync(resultPath, "utf8"))).toMatchObject({ verdict: "accept" });
  });

  it("runs a research helper session and writes a free-form cited brief back", async () => {
    const root = tempRoot();
    installProfiles(root);
    installHelperSkill(root, "research");
    const worktree = join(root, ".workflow/worktrees/run-adapter/lane-a");
    mkdirSync(worktree, { recursive: true });
    const runDir = join(root, ".workflow/runs/run-adapter");
    const requestsDir = join(runDir, "helpers/lane-a/requests");
    const resultsDir = join(runDir, "helpers/lane-a/results");
    const verdictsDir = join(runDir, "helpers/lane-a/verdicts");
    const reportPath = join(runDir, "reports/lane-a.json");
    const resultPath = join(resultsDir, "1-research.json");
    const rawPath = join(verdictsDir, "1-research.raw");
    const briefText = "# Findings\n\nUse `cacheTag` for tag invalidation.\n\nSources: https://nextjs.org/docs/app/api-reference/functions/cacheTag\n";
    const helperMessages: string[] = [];
    let reportWritten = false;
    let workerSessionId = "";
    const fake = createFakeTmux({
      onSubmit: (session, message) => {
        if (session.includes("-h-")) {
          helperMessages.push(message);
          writeFileSync(rawPath, briefText);
        } else {
          writeFileSync(
            join(requestsDir, "1-research.json"),
            JSON.stringify({ helper: "research", prompt: "Which caching API is current for Next.js 15?" }),
          );
        }
      },
    });
    const adapter = createTmuxSessionAdapter({
      binding,
      root,
      exec: fake.exec,
      now: () => 0,
      sleep: async () => {
        if (
          !reportWritten &&
          helperMessages.length > 0 &&
          existsSync(resultPath) &&
          fake.sessions.size === 1 &&
          fake.sessions.has(workerSessionId)
        ) {
          reportWritten = true;
          writeFileSync(reportPath, JSON.stringify(workerReport()));
        }
      },
    });
    const brief = adapterBrief({ branch: "workflow/run-adapter/lane-a", worktreePath: worktree });
    const handle = await adapter.dispatch(brief);
    workerSessionId = handle.sessionId;
    const report = await adapter.collect(handle);
    expect(report.status).toBe("done");
    expect(helperMessages).toHaveLength(1);
    expect(helperMessages[0]).toContain("You are a read-only helper: research.");
    expect(helperMessages[0]).toContain(join(root, ".agents/skills/research/SKILL.md"));
    expect(helperMessages[0]).toContain("Write your brief to:");
    expect(helperMessages[0]).not.toContain('"verdict" field');
    expect(JSON.parse(readFileSync(resultPath, "utf8"))).toEqual({ helper: "research", brief: briefText.trim() });
  });

  it("writes an error result and starts no helper session when the helper skill is missing", async () => {
    const root = tempRoot();
    installProfiles(root);
    const runDir = join(root, ".workflow/runs/run-adapter");
    const requestsDir = join(runDir, "helpers/lane-a/requests");
    const resultsDir = join(runDir, "helpers/lane-a/results");
    const reportPath = join(runDir, "reports/lane-a.json");
    const resultPath = join(resultsDir, "1-judge-plan.json");
    let reportWritten = false;
    const fake = createFakeTmux({
      onSubmit: (session) => {
        if (!session.includes("-h-")) {
          writeFileSync(
            join(requestsDir, "1-judge-plan.json"),
            JSON.stringify({ helper: "judge-plan", prompt: "Review plan" }),
          );
        }
      },
    });
    const adapter = createTmuxSessionAdapter({
      binding,
      root,
      exec: fake.exec,
      now: () => 0,
      sleep: async () => {
        if (!reportWritten && existsSync(resultPath)) {
          reportWritten = true;
          writeFileSync(reportPath, JSON.stringify(workerReport()));
        }
      },
    });
    const handle = await adapter.dispatch(adapterBrief());
    const report = await adapter.collect(handle);
    expect(report.status).toBe("done");
    expect(readFileSync(resultPath, "utf8")).toContain("helper skill not installed in the main repo");
    expect(fake.calls.filter((args) => args[2] === "new-session")).toHaveLength(1);
  });

  it("rejects a malformed helper request without starting a helper session", async () => {
    const root = tempRoot();
    const runDir = join(root, ".workflow/runs/run-adapter");
    const requestsDir = join(runDir, "helpers/lane-a/requests");
    const resultsDir = join(runDir, "helpers/lane-a/results");
    const reportPath = join(runDir, "reports/lane-a.json");
    const resultPath = join(resultsDir, "1-bad.json");
    let reportWritten = false;
    const fake = createFakeTmux({
      onSubmit: (session) => {
        if (!session.includes("-h-")) {
          writeFileSync(join(requestsDir, "1-bad.json"), JSON.stringify({ helper: "Bad_Name", prompt: "x" }));
        }
      },
    });
    const adapter = createTmuxSessionAdapter({
      binding,
      root,
      exec: fake.exec,
      now: () => 0,
      sleep: async () => {
        if (!reportWritten && existsSync(resultPath)) {
          reportWritten = true;
          writeFileSync(reportPath, JSON.stringify(workerReport()));
        }
      },
    });
    const handle = await adapter.dispatch(adapterBrief());
    await adapter.collect(handle);
    expect(readFileSync(resultPath, "utf8")).toContain("kebab-case");
    expect(fake.calls.filter((args) => args[2] === "new-session")).toHaveLength(1);
  });

  it("discards a helper verdict when the helper modifies the worktree", async () => {
    const root = tempRoot();
    installProfiles(root);
    installHelperSkill(root);
    const worktree = join(root, ".workflow/worktrees/run-adapter/lane-a");
    mkdirSync(worktree, { recursive: true });
    writeFileSync(join(worktree, "README.md"), "base\n");
    for (const args of [
      ["init", "-q"],
      ["config", "user.email", "test@example.com"],
      ["config", "user.name", "Test"],
      ["add", "."],
      ["commit", "-q", "-m", "init"],
    ]) {
      const result = spawnSync("git", ["-C", worktree, ...args], { encoding: "utf8" });
      expect(result.status).toBe(0);
    }
    const runDir = join(root, ".workflow/runs/run-adapter");
    const requestsDir = join(runDir, "helpers/lane-a/requests");
    const resultsDir = join(runDir, "helpers/lane-a/results");
    const verdictsDir = join(runDir, "helpers/lane-a/verdicts");
    const reportPath = join(runDir, "reports/lane-a.json");
    const resultPath = join(resultsDir, "1-judge-plan.json");
    const verdictPath = join(verdictsDir, "1-judge-plan.raw");
    let reportWritten = false;
    let workerSessionId = "";
    const fake = createFakeTmux({
      onSubmit: (session) => {
        if (session.includes("-h-")) {
          writeFileSync(join(worktree, "README.md"), "changed by helper\n");
          writeFileSync(verdictPath, JSON.stringify({ verdict: "accept", checks: [], feedback: "" }));
        } else {
          writeFileSync(
            join(requestsDir, "1-judge-plan.json"),
            JSON.stringify({ helper: "judge-plan", prompt: "Review plan" }),
          );
        }
      },
    });
    const adapter = createTmuxSessionAdapter({
      binding,
      root,
      exec: fake.exec,
      now: () => 0,
      sleep: async () => {
        if (
          !reportWritten &&
          existsSync(resultPath) &&
          fake.sessions.size === 1 &&
          fake.sessions.has(workerSessionId)
        ) {
          reportWritten = true;
          writeFileSync(reportPath, JSON.stringify(workerReport()));
        }
      },
    });
    const handle = await adapter.dispatch(
      adapterBrief({ branch: "workflow/run-adapter/lane-a", worktreePath: worktree }),
    );
    workerSessionId = handle.sessionId;
    const report = await adapter.collect(handle);
    expect(report.status).toBe("done");
    const resultText = readFileSync(resultPath, "utf8");
    expect(resultText).toContain("modified the worktree");
    expect(resultText).not.toContain('"verdict": "accept"');
  });

  it("rejects a worker-created result file instead of trusting it", async () => {
    const root = tempRoot();
    installProfiles(root);
    installHelperSkill(root);
    const runDir = join(root, ".workflow/runs/run-adapter");
    const requestsDir = join(runDir, "helpers/lane-a/requests");
    const resultsDir = join(runDir, "helpers/lane-a/results");
    const reportPath = join(runDir, "reports/lane-a.json");
    const resultPath = join(resultsDir, "1-judge-plan.json");
    let reportWritten = false;
    const fake = createFakeTmux({
      onSubmit: (session) => {
        if (!session.includes("-h-")) {
          writeFileSync(
            join(requestsDir, "1-judge-plan.json"),
            JSON.stringify({ helper: "judge-plan", prompt: "Review plan" }),
          );
          writeFileSync(resultPath, JSON.stringify({ verdict: "accept", checks: [], feedback: "" }));
        }
      },
    });
    const adapter = createTmuxSessionAdapter({
      binding,
      root,
      exec: fake.exec,
      now: () => 0,
      sleep: async () => {
        if (!reportWritten && existsSync(resultPath) && readFileSync(resultPath, "utf8").includes("already existed")) {
          reportWritten = true;
          writeFileSync(reportPath, JSON.stringify(workerReport()));
        }
      },
    });
    const handle = await adapter.dispatch(adapterBrief());
    const report = await adapter.collect(handle);
    expect(report.status).toBe("done");
    expect(readFileSync(resultPath, "utf8")).toContain("already existed before the helper started");
    expect(fake.calls.filter((args) => args[2] === "new-session")).toHaveLength(1);
  });

  it("rejects a helper that the pinned profile does not allow", async () => {
    const root = tempRoot();
    installProfiles(root);
    installHelperSkill(root, "explore-code");
    const runDir = join(root, ".workflow/runs/run-adapter");
    const requestsDir = join(runDir, "helpers/lane-a/requests");
    const resultsDir = join(runDir, "helpers/lane-a/results");
    const reportPath = join(runDir, "reports/lane-a.json");
    const resultPath = join(resultsDir, "1-explore.json");
    let reportWritten = false;
    const fake = createFakeTmux({
      onSubmit: (session) => {
        if (!session.includes("-h-")) {
          writeFileSync(
            join(requestsDir, "1-explore.json"),
            JSON.stringify({ helper: "explore-code", prompt: "Explore" }),
          );
        }
      },
    });
    const adapter = createTmuxSessionAdapter({
      binding,
      root,
      exec: fake.exec,
      now: () => 0,
      sleep: async () => {
        if (!reportWritten && existsSync(resultPath)) {
          reportWritten = true;
          writeFileSync(reportPath, JSON.stringify(workerReport()));
        }
      },
    });
    const handle = await adapter.dispatch(adapterBrief());
    await adapter.collect(handle);
    expect(readFileSync(resultPath, "utf8")).toContain("not allowed by profile swe-workflow");
    expect(fake.calls.filter((args) => args[2] === "new-session")).toHaveLength(1);
  });

  it("writes an error result when a helper session times out", async () => {
    const root = tempRoot();
    installProfiles(root);
    installHelperSkill(root);
    const runDir = join(root, ".workflow/runs/run-adapter");
    const requestsDir = join(runDir, "helpers/lane-a/requests");
    const resultsDir = join(runDir, "helpers/lane-a/results");
    const reportPath = join(runDir, "reports/lane-a.json");
    const resultPath = join(resultsDir, "1-judge-plan.json");
    let reportWritten = false;
    let clock = 0;
    const fake = createFakeTmux({
      onSubmit: (session) => {
        if (!session.includes("-h-")) {
          writeFileSync(
            join(requestsDir, "1-judge-plan.json"),
            JSON.stringify({ helper: "judge-plan", prompt: "Review plan" }),
          );
        }
      },
    });
    const adapter = createTmuxSessionAdapter({
      binding,
      root,
      exec: fake.exec,
      now: () => clock,
      helperTimeoutMs: 2500,
      sleep: async () => {
        clock += 250;
        if (!reportWritten && existsSync(resultPath)) {
          reportWritten = true;
          writeFileSync(reportPath, JSON.stringify(workerReport()));
        }
      },
    });
    const handle = await adapter.dispatch(adapterBrief());
    await adapter.collect(handle);
    expect(readFileSync(resultPath, "utf8")).toContain("timed out waiting for judge-plan result");
    expect(fake.killed.some((name) => name.includes("-h-"))).toBe(true);
  });

  it("polls until a helper writes a valid verdict instead of accepting partial JSON", async () => {
    const root = tempRoot();
    installProfiles(root);
    installHelperSkill(root);
    const runDir = join(root, ".workflow/runs/run-adapter");
    const requestsDir = join(runDir, "helpers/lane-a/requests");
    const resultsDir = join(runDir, "helpers/lane-a/results");
    const verdictsDir = join(runDir, "helpers/lane-a/verdicts");
    const reportPath = join(runDir, "reports/lane-a.json");
    const resultPath = join(resultsDir, "1-judge-plan.json");
    const verdictPath = join(verdictsDir, "1-judge-plan.raw");
    let helperSubmitted = false;
    let sleepsAfterSubmit = 0;
    let fixed = false;
    let reportWritten = false;
    let workerSessionId = "";
    const fake = createFakeTmux({
      onSubmit: (session) => {
        if (session.includes("-h-")) {
          helperSubmitted = true;
          writeFileSync(verdictPath, '{"verdict":');
        } else {
          writeFileSync(
            join(requestsDir, "1-judge-plan.json"),
            JSON.stringify({ helper: "judge-plan", prompt: "Review plan" }),
          );
        }
      },
    });
    const adapter = createTmuxSessionAdapter({
      binding,
      root,
      exec: fake.exec,
      now: () => 0,
      sleep: async () => {
        if (helperSubmitted && !fixed) {
          sleepsAfterSubmit += 1;
          if (sleepsAfterSubmit === 8) {
            fixed = true;
            writeFileSync(verdictPath, JSON.stringify({ verdict: "accept", checks: [], feedback: "" }));
          }
        }
        if (
          !reportWritten &&
          fixed &&
          existsSync(resultPath) &&
          fake.sessions.size === 1 &&
          fake.sessions.has(workerSessionId)
        ) {
          reportWritten = true;
          writeFileSync(reportPath, JSON.stringify(workerReport()));
        }
      },
    });
    const handle = await adapter.dispatch(adapterBrief());
    workerSessionId = handle.sessionId;
    const report = await adapter.collect(handle);
    expect(report.status).toBe("done");
    expect(JSON.parse(readFileSync(resultPath, "utf8"))).toMatchObject({ verdict: "accept" });
  });

  it("polls until a research brief stops growing instead of accepting a partial write", async () => {
    const root = tempRoot();
    installProfiles(root);
    installHelperSkill(root, "research");
    const worktree = join(root, ".workflow/worktrees/run-adapter/lane-a");
    mkdirSync(worktree, { recursive: true });
    const runDir = join(root, ".workflow/runs/run-adapter");
    const requestsDir = join(runDir, "helpers/lane-a/requests");
    const resultsDir = join(runDir, "helpers/lane-a/results");
    const verdictsDir = join(runDir, "helpers/lane-a/verdicts");
    const reportPath = join(runDir, "reports/lane-a.json");
    const resultPath = join(resultsDir, "1-research.json");
    const rawPath = join(verdictsDir, "1-research.raw");
    const fullBrief = "# Findings\n\nUse `cacheTag` for tag invalidation.\n\nSources: https://nextjs.org/docs";
    let helperSubmitted = false;
    let sleepsAfterSubmit = 0;
    let fixed = false;
    let reportWritten = false;
    let workerSessionId = "";
    const fake = createFakeTmux({
      onSubmit: (session) => {
        if (session.includes("-h-")) {
          helperSubmitted = true;
          writeFileSync(rawPath, "# Findings\n\nUse `cache");
        } else {
          writeFileSync(
            join(requestsDir, "1-research.json"),
            JSON.stringify({ helper: "research", prompt: "Which caching API is current for Next.js 15?" }),
          );
        }
      },
    });
    const adapter = createTmuxSessionAdapter({
      binding,
      root,
      exec: fake.exec,
      now: () => 0,
      sleep: async () => {
        if (helperSubmitted && !fixed) {
          sleepsAfterSubmit += 1;
          if (sleepsAfterSubmit === 1) {
            fixed = true;
            writeFileSync(rawPath, fullBrief);
          }
        }
        if (
          !reportWritten &&
          fixed &&
          existsSync(resultPath) &&
          fake.sessions.size === 1 &&
          fake.sessions.has(workerSessionId)
        ) {
          reportWritten = true;
          writeFileSync(reportPath, JSON.stringify(workerReport()));
        }
      },
    });
    const brief = adapterBrief({ branch: "workflow/run-adapter/lane-a", worktreePath: worktree });
    const handle = await adapter.dispatch(brief);
    workerSessionId = handle.sessionId;
    const report = await adapter.collect(handle);
    expect(report.status).toBe("done");
    expect(JSON.parse(readFileSync(resultPath, "utf8"))).toEqual({ helper: "research", brief: fullBrief });
  });

  it("runs multiple helper requests one at a time", async () => {
    const root = tempRoot();
    installProfiles(root);
    installHelperSkill(root, "judge-plan");
    installHelperSkill(root, "judge-pr");
    const runDir = join(root, ".workflow/runs/run-adapter");
    const requestsDir = join(runDir, "helpers/lane-a/requests");
    const resultsDir = join(runDir, "helpers/lane-a/results");
    const verdictsDir = join(runDir, "helpers/lane-a/verdicts");
    const reportPath = join(runDir, "reports/lane-a.json");
    const helperMessages: string[] = [];
    let request2Written = false;
    let reportWritten = false;
    let workerSessionId = "";
    const fake = createFakeTmux({
      onSubmit: (session, message) => {
        if (session.includes("-h-")) {
          helperMessages.push(message);
          const name = helperMessages.length === 1 ? "1-judge-plan" : "2-judge-pr";
          writeFileSync(
            join(verdictsDir, `${name}.raw`),
            JSON.stringify({ verdict: "accept", checks: [], feedback: "" }),
          );
        } else {
          writeFileSync(
            join(requestsDir, "1-judge-plan.json"),
            JSON.stringify({ helper: "judge-plan", prompt: "Review plan" }),
          );
        }
      },
    });
    const adapter = createTmuxSessionAdapter({
      binding,
      root,
      exec: fake.exec,
      now: () => 0,
      sleep: async () => {
        const onlyWorker = fake.sessions.size === 1 && fake.sessions.has(workerSessionId);
        if (
          !request2Written &&
          onlyWorker &&
          existsSync(join(resultsDir, "1-judge-plan.json"))
        ) {
          request2Written = true;
          writeFileSync(
            join(requestsDir, "2-judge-pr.json"),
            JSON.stringify({ helper: "judge-pr", prompt: "Review PR" }),
          );
        } else if (
          request2Written &&
          !reportWritten &&
          onlyWorker &&
          existsSync(join(resultsDir, "2-judge-pr.json"))
        ) {
          reportWritten = true;
          writeFileSync(reportPath, JSON.stringify(workerReport()));
        }
      },
    });
    const handle = await adapter.dispatch(adapterBrief());
    workerSessionId = handle.sessionId;
    const report = await adapter.collect(handle);
    expect(report.status).toBe("done");
    expect(helperMessages).toHaveLength(2);
    expect(helperMessages[0]).toContain("judge-plan");
    expect(helperMessages[1]).toContain("judge-pr");
    const helperKilled = fake.killed.filter((name) => name.includes("-h-"));
    expect(helperKilled).toHaveLength(2);
    expect(JSON.parse(readFileSync(join(resultsDir, "1-judge-plan.json"), "utf8"))).toMatchObject({ verdict: "accept" });
    expect(JSON.parse(readFileSync(join(resultsDir, "2-judge-pr.json"), "utf8"))).toMatchObject({ verdict: "accept" });
  });
});

describe("runner helper gates", () => {
  function writeGateExchange(root: string, runId: string, name: string, helper: string, result: unknown): void {
    const requestsDir = join(root, ".workflow/runs", runId, "helpers/lane-a/requests");
    const resultsDir = join(root, ".workflow/runs", runId, "helpers/lane-a/results");
    mkdirSync(requestsDir, { recursive: true });
    mkdirSync(resultsDir, { recursive: true });
    writeFileSync(join(requestsDir, `${name}.json`), JSON.stringify({ helper, prompt: "review" }));
    writeFileSync(join(resultsDir, `${name}.json`), JSON.stringify(result));
  }

  it("accepts a lane only when every required helper verdict is accept", async () => {
    const root = tempRoot();
    writeGateExchange(root, "run-gates", "1-judge-plan", "judge-plan", {
      item: "1-judge-plan",
      checks: [],
      verdict: "accept",
      feedback: "",
    });
    writeGateExchange(root, "run-gates", "2-judge-pr", "judge-pr", {
      item: "2-judge-pr",
      checks: [],
      verdict: "accept",
      feedback: "",
    });
    const result = await runOrchestration({
      root,
      binding,
      plan: oneLanePlan,
      adapter: createFakeAdapter(),
      profiles,
      runId: "run-gates",
      enforceHelperGates: true,
    });
    expect(result.lanes.a?.state).toBe("merge_queued");
    const gate = result.events.find((event) => event.type === "gate.verdict")!;
    expect(gate.data.evaluated).toEqual(["report-contract", "evidence-pins", "helper:plan", "helper:pr"]);
    const helperVerdicts = gate.data.helperVerdicts as Array<Record<string, unknown>>;
    expect(helperVerdicts.map((item) => item.helper)).toEqual(["judge-plan", "judge-pr"]);
    expect(helperVerdicts.map((item) => item.verdict)).toEqual(["accept", "accept"]);
    expect(typeof helperVerdicts[0]?.verdictSha256).toBe("string");
    const evidence = result.evidence[0]!;
    expect(evidence.inputs.map((input) => input.label)).toEqual([
      "report",
      "verification-commands",
      "helper-verdict:plan",
      "helper-verdict:pr",
    ]);
    expect(verifyEvidenceIntegrity(evidence)).toBe(true);
  });

  it("escalates without merge.requested when a helper verdict is missing, rejected or errored", async () => {
    const cases: Array<{ runId: string; setup?: (root: string) => void; expected: RegExp }> = [
      { runId: "run-gate-missing", expected: /judge-plan for gate plan: missing/ },
      {
        runId: "run-gate-reject",
        setup: (root) =>
          writeGateExchange(root, "run-gate-reject", "1-judge-plan", "judge-plan", {
            item: "1-judge-plan",
            checks: [],
            verdict: "reject",
            feedback: "fix the plan first",
          }),
        expected: /judge-plan for gate plan: reject \(fix the plan first\)/,
      },
      {
        runId: "run-gate-error",
        setup: (root) =>
          writeGateExchange(root, "run-gate-error", "1-judge-plan", "judge-plan", {
            error: "helper session timed out",
          }),
        expected: /judge-plan for gate plan: error \(helper session timed out\)/,
      },
    ];
    for (const item of cases) {
      const root = tempRoot();
      item.setup?.(root);
      const result = await runOrchestration({
        root,
        binding,
        plan: oneLanePlan,
        adapter: createFakeAdapter(),
        profiles,
        runId: item.runId,
        enforceHelperGates: true,
      });
      expect(result.lanes.a?.state).toBe("awaiting_human");
      expect(result.lanes.a?.escalation?.question).toMatch(item.expected);
      expect(result.evidence).toHaveLength(0);
      expect(result.report.items[0]?.outcome).toBe("remaining");
      expect(result.events.map((event) => event.type)).not.toContain("merge.requested");
    }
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

  it("installs into a target, runs validate and starts the installed helper launcher", () => {
    const target = tempRoot();
    writeFileSync(join(target, "AGENTS.md"), "# Pilot\n");
    const cli = join(repoRoot, ".agent/scripts/orchestrate.ts");
    const dry = spawnSync(process.execPath, [cli, "install", "--target", target, "--dry-run"], {
      cwd: target,
      encoding: "utf8",
    });
    expect(dry.status).toBe(0);
    const dryOutput = JSON.parse(dry.stdout) as { dryRun: boolean; agentsAction: string };
    expect(dryOutput.dryRun).toBe(true);
    expect(dryOutput.agentsAction).toBe("appended");
    expect(existsSync(join(target, ".agents"))).toBe(false);
    expect(readFileSync(join(target, "AGENTS.md"), "utf8")).toBe("# Pilot\n");

    const real = spawnSync(process.execPath, [cli, "install", "--target", target], {
      cwd: target,
      encoding: "utf8",
    });
    expect(real.status).toBe(0);
    const launcher = join(target, ".agents/skills/orchestrate/bin/orchestrate");
    expect(existsSync(launcher)).toBe(true);
    for (const name of ["swe-workflow", "judge-plan", "judge-pr", "research"]) {
      expect(existsSync(join(target, ".agents/skills", name, "SKILL.md"))).toBe(true);
    }
    expect(readFileSync(join(target, "AGENTS.md"), "utf8")).toContain("<!-- orchestrate:start -->");

    const planPath = join(target, "one-lane.json");
    writeFileSync(planPath, readFileSync(join(repoRoot, "tests/fixtures/orchestrate/one-lane.json")));
    const validated = spawnSync(launcher, ["validate", "--plan", planPath], {
      cwd: target,
      encoding: "utf8",
    });
    expect(validated.status).toBe(0);
    const validatedOutput = JSON.parse(validated.stdout) as {
      ok: boolean;
      tasks: number;
      waves: string[][];
    };
    expect(validatedOutput).toMatchObject({ ok: true, tasks: 1, waves: [["a"]] });
  });

  it("runs two harnesses in one workspace, reads only the selected binding and records it", () => {
    const root = tempRoot();
    mkdirSync(join(root, ".agents/skills/orchestrate"), { recursive: true });
    cpSync(join(repoRoot, ".agents/skills/orchestrate"), join(root, ".agents/skills/orchestrate"), { recursive: true });
    const harnessesDir = join(root, ".agents/skills/orchestrate/harnesses");
    writeFileSync(join(harnessesDir, "broken.yaml"), "id: broken\ntransport: [\n");
    const planPath = join(root, "one-lane.json");
    writeFileSync(planPath, readFileSync(join(repoRoot, "tests/fixtures/orchestrate/one-lane.json")));
    const cli = join(repoRoot, ".agent/scripts/orchestrate.ts");
    for (const [id, transport] of [
      ["freebuff", "session"],
      ["capy", "account"],
    ] as const) {
      const dry = spawnSync(process.execPath, [cli, "--harness", id, "--plan", planPath, "--dry-run"], {
        cwd: root,
        encoding: "utf8",
      });
      expect(dry.status).toBe(0);
      expect(dry.stderr).toBe("");
      const output = JSON.parse(dry.stdout) as { runDir: string; events: number };
      expect(output.events).toBe(8);
      const started = JSON.parse(readFileSync(join(output.runDir, "events.jsonl"), "utf8").split("\n")[0]!) as {
        type: string;
        data: { harnessId?: string; bindingFile?: string; transport?: string };
      };
      expect(started.type).toBe("run.started");
      expect(started.data).toMatchObject({
        harnessId: id,
        bindingFile: `.agents/skills/orchestrate/harnesses/${id}.yaml`,
        transport,
      });
    }
    expect(readdirSync(join(root, ".workflow/runs"))).toHaveLength(2);
    const missing = spawnSync(process.execPath, [cli, "--harness", "missing", "--plan", planPath, "--dry-run"], {
      cwd: root,
      encoding: "utf8",
    });
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain("not found");
    expect(readdirSync(join(root, ".workflow/runs"))).toHaveLength(2);
  });

  it("rejects a local real run for the capy account binding and still allows dry-run", () => {
    const root = tempRoot();
    mkdirSync(join(root, ".agents/skills/orchestrate"), { recursive: true });
    cpSync(join(repoRoot, ".agents/skills/orchestrate"), join(root, ".agents/skills/orchestrate"), { recursive: true });
    const planPath = join(root, "one-lane.json");
    writeFileSync(planPath, readFileSync(join(repoRoot, "tests/fixtures/orchestrate/one-lane.json")));
    const cli = join(repoRoot, ".agent/scripts/orchestrate.ts");
    const real = spawnSync(process.execPath, [cli, "--harness", "capy", "--plan", planPath], {
      cwd: root,
      encoding: "utf8",
    });
    expect(real.status).toBe(1);
    expect(real.stderr).toContain('uses transport "account"');
    expect(real.stderr).toContain("SETUP.md");
    expect(existsSync(join(root, ".workflow"))).toBe(false);
    const dry = spawnSync(process.execPath, [cli, "--harness", "capy", "--plan", planPath, "--dry-run"], {
      cwd: root,
      encoding: "utf8",
    });
    expect(dry.status).toBe(0);
    expect(dry.stderr).toBe("");
    const output = JSON.parse(dry.stdout) as { events: number; evidence: string[] };
    expect(output.events).toBe(8);
    expect(output.evidence).toEqual(["ev-lane-a"]);
  });
});
