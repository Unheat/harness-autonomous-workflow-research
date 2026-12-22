/**
 * Tmux session adapter (`session` transport, tmux worker start). Runs a fresh
 * TUI in an isolated tmux server, selects model/effort with the /model picker,
 * pastes one dispatch message, waits for the worker report file and tears the
 * session down. One deadline covers startup, picker and collect.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { DispatchHandle, WorkerAdapter } from "./adapter.js";
import { composeDispatchMessage } from "./dispatch-message.js";
import { requireEnum, requireNonEmptyString, requireRecord, ValidationError } from "./errors.js";
import type { HarnessBinding } from "./harness-binding.js";
import { createBrief, createWorkerReport, type Brief, type WorkerReport } from "./report.js";
import { assertSafeSegment, reportRelativePath, runDirFor } from "./run-paths.js";
import { spawnTmux, type TmuxExec } from "./tmux-exec.js";
import {
  DEFAULT_POLL_INTERVAL_MS,
  DEFAULT_READY_TIMEOUT_MS,
  DEFAULT_WORKER_PROMPT,
  MAX_PICKER_STEPS,
  TMUX_COLS,
  TMUX_READY_PROMPT,
  TMUX_ROWS,
  TMUX_SOCKET,
  isModelMenu,
  isReadyPane,
  isReasoningMenu,
  matchesEffort,
  matchesModel,
  selectedLine,
  statusMatches,
} from "./tmux-tui.js";

export interface TmuxAdapterOptions {
  readonly binding: HarnessBinding;
  readonly root: string;
  readonly workerPromptPath?: string;
  readonly socket?: string;
  readonly exec?: TmuxExec;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly now?: () => number;
  readonly pollIntervalMs?: number;
  readonly readyTimeoutMs?: number;
  readonly sessionPrefix?: string;
}

interface SessionState {
  readonly brief: Brief;
  readonly reportPath: string;
  readonly absReportPath: string;
  readonly deadline: number;
}

export function createTmuxSessionAdapter(options: TmuxAdapterOptions): WorkerAdapter {
  const { binding } = options;
  const worker = binding.worker;
  if (binding.transport !== "session") {
    throw new ValidationError("INVALID_STATE", `tmux adapter needs transport "session"; got "${binding.transport}"`);
  }
  if (worker.start !== "tmux" || worker.command === undefined) {
    throw new ValidationError("INVALID_STATE", `tmux adapter needs worker.start "tmux" with a command`);
  }
  if (worker.brief !== "paste" || worker.collect !== "report-file") {
    throw new ValidationError("INVALID_STATE", "tmux adapter needs worker.brief paste and worker.collect report-file");
  }
  const root = resolve(options.root);
  const socket = options.socket ?? TMUX_SOCKET;
  const exec = options.exec ?? spawnTmux;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const now = options.now ?? (() => Date.now());
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const timeoutMs = binding.timeoutMinutes * 60_000;
  const readyTimeoutMs = options.readyTimeoutMs ?? Math.min(DEFAULT_READY_TIMEOUT_MS, timeoutMs);
  const workerPromptPath = options.workerPromptPath ?? DEFAULT_WORKER_PROMPT;
  const sessionPrefix = options.sessionPrefix ?? "fb";
  const sessions = new Map<string, SessionState>();
  let counter = 0;

  const tmux = (...args: string[]): string => exec(["-L", socket, ...args]);
  const capture = (session: string): string => tmux("capture-pane", "-t", session, "-p");

  function killSession(session: string): void {
    try {
      tmux("kill-session", "-t", session);
    } catch {
      // Teardown is best effort; the session may already be gone.
    }
  }

  function sendKey(session: string, key: string): void {
    tmux("send-keys", "-t", session, key);
  }

  async function waitFor(
    session: string,
    predicate: (pane: string) => boolean,
    deadline: number,
    message: string,
  ): Promise<string> {
    for (;;) {
      const pane = capture(session);
      if (predicate(pane)) return pane;
      if (now() >= deadline) throw new ValidationError("INVALID_STATE", message);
      await sleep(pollIntervalMs);
    }
  }

  function windowDeadline(sessionDeadline: number): number {
    return Math.min(sessionDeadline, now() + readyTimeoutMs);
  }

  async function findOption(
    session: string,
    match: (content: string | undefined) => boolean,
    description: string,
    deadline: number,
  ): Promise<void> {
    for (const [key, steps] of [["Down", MAX_PICKER_STEPS], ["Up", MAX_PICKER_STEPS * 2]] as const) {
      for (let step = 0; step <= steps; step += 1) {
        if (match(selectedLine(capture(session)))) return;
        if (step === steps) break;
        if (now() >= deadline) {
          throw new ValidationError("INVALID_STATE", `worker session ${session}: timed out selecting ${description}`);
        }
        sendKey(session, key);
        await sleep(pollIntervalMs);
      }
    }
    throw new ValidationError("INVALID_STATE", `worker session ${session}: ${description} not found in picker`);
  }

  async function chooseModel(session: string, deadline: number): Promise<void> {
    const model = worker.model;
    if (model === undefined) return;
    tmux("send-keys", "-t", session, "-l", "/model");
    sendKey(session, "Enter");
    await waitFor(
      session,
      isModelMenu,
      windowDeadline(deadline),
      `worker session ${session}: /model picker did not open`,
    );
    await findOption(session, (content) => matchesModel(content, model), `model "${model}"`, deadline);
    if (worker.effort !== undefined) {
      const effort = worker.effort;
      sendKey(session, "Tab");
      await waitFor(
        session,
        isReasoningMenu,
        windowDeadline(deadline),
        `worker session ${session}: reasoning picker did not open`,
      );
      await findOption(session, (content) => matchesEffort(content, effort), `effort "${effort}"`, deadline);
      sendKey(session, "Enter");
      await waitFor(
        session,
        isModelMenu,
        windowDeadline(deadline),
        `worker session ${session}: model picker did not return after saving effort`,
      );
    }
    sendKey(session, "Enter");
    const expectedStatus = worker.effort === undefined ? model : `${model} • ${worker.effort}`;
    await waitFor(
      session,
      (pane) => statusMatches(pane, expectedStatus),
      windowDeadline(deadline),
      `worker session ${session}: status line does not show "${expectedStatus}"`,
    );
  }

  return {
    transport: "session",
    async dispatch(brief: Brief): Promise<DispatchHandle> {
      const parsed = createBrief(brief);
      const runId = assertSafeSegment(parsed.runId, "runId");
      const laneId = assertSafeSegment(parsed.laneId, "laneId");
      const deadline = now() + timeoutMs;
      counter += 1;
      const safeLane = laneId.replace(/[^a-zA-Z0-9_-]/g, "-");
      const session = `${sessionPrefix}-${safeLane}-${counter}`;
      const runDir = runDirFor(root, runId);
      const reportPath = reportRelativePath(runId, laneId);
      const absReportPath = join(runDir, "reports", `${laneId}.json`);
      mkdirSync(join(runDir, "reports"), { recursive: true });
      mkdirSync(join(runDir, "dispatches"), { recursive: true });
      const dispatchFile = join(runDir, "dispatches", `${laneId}.md`);
      writeFileSync(
        dispatchFile,
        composeDispatchMessage({
          workerPromptPath,
          brief: parsed,
          helpersMode: binding.helpers.mode,
          reportPath,
        }),
      );
      try {
        tmux("new-session", "-d", "-s", session, "-x", TMUX_COLS, "-y", TMUX_ROWS, "-c", root, worker.command);
        await waitFor(
          session,
          isReadyPane,
          windowDeadline(deadline),
          `worker session ${session} did not show "${TMUX_READY_PROMPT}"`,
        );
        await chooseModel(session, deadline);
        tmux("load-buffer", "-b", `p-${session}`, dispatchFile);
        tmux("paste-buffer", "-p", "-b", `p-${session}`, "-t", session);
        sendKey(session, "Enter");
      } catch (error) {
        killSession(session);
        throw error;
      }
      sessions.set(session, { brief: parsed, reportPath, absReportPath, deadline });
      return Object.freeze({ transport: "session", laneId, sessionId: session });
    },
    async collect(handle: DispatchHandle): Promise<WorkerReport> {
      const raw = requireRecord(handle, "handle");
      requireEnum(raw.transport, "handle.transport", ["session"] as const);
      const sessionId = requireNonEmptyString(raw.sessionId, "handle.sessionId");
      const state = sessions.get(sessionId);
      if (state === undefined || state.brief.laneId !== raw.laneId) {
        throw new ValidationError("INVALID_STATE", `unknown worker session: ${sessionId}`);
      }
      try {
        for (;;) {
          if (existsSync(state.absReportPath)) {
            try {
              return createWorkerReport(JSON.parse(readFileSync(state.absReportPath, "utf8")));
            } catch (error) {
              if (!(error instanceof SyntaxError)) throw error;
            }
          }
          if (now() >= state.deadline) {
            throw new ValidationError(
              "INVALID_STATE",
              `worker session ${sessionId} timed out waiting for report ${state.reportPath} after ${binding.timeoutMinutes} minutes`,
            );
          }
          await sleep(pollIntervalMs);
        }
      } finally {
        killSession(sessionId);
        sessions.delete(sessionId);
      }
    },
  };
}
