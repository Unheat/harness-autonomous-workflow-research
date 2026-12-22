/**
 * Tmux session adapter (`session` transport, tmux worker start). Runs a fresh
 * TUI in an isolated tmux server, selects model/effort with the /model picker,
 * pastes one dispatch message, waits for the worker report file and tears the
 * session down.
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { WORKER_TRANSPORTS, type DispatchHandle, type WorkerAdapter } from "./adapter.js";
import { requireEnum, requireNonEmptyString, requireRecord, ValidationError } from "./errors.js";
import type { HarnessBinding } from "./harness-binding.js";
import { createBrief, createWorkerReport, type Brief, type WorkerReport } from "./report.js";

export const TMUX_SOCKET = "fb-orch";
export const TMUX_READY_PROMPT = "Enter a coding task or / for commands";
export const TMUX_MODEL_HINT = "choose model";
export const TMUX_REASONING_HINT = "Enter save";
export const TMUX_COLS = "140";
export const TMUX_ROWS = "45";
export const DEFAULT_POLL_INTERVAL_MS = 250;
export const DEFAULT_READY_TIMEOUT_MS = 60_000;
export const DEFAULT_WORKER_PROMPT = ".agents/skills/orchestrate/worker.md";
export const MAX_PICKER_STEPS = 30;

const SELECTED_MARKER = "›";
const REPORT_DIR = ".workflow/runs";
const SAFE_SEGMENT = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/;

export type TmuxExec = (args: readonly string[]) => string;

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
  readonly session: string;
  readonly reportPath: string;
  readonly absReportPath: string;
}

/** Default executor: runs `tmux` with the full argument list (including -L socket). */
export function spawnTmux(args: readonly string[]): string {
  const result = spawnSync("tmux", [...args], { encoding: "utf8" });
  if (result.error) throw new ValidationError("INVALID_STATE", `tmux failed: ${result.error.message}`);
  if (result.status !== 0) {
    const detail = (result.stderr ?? "").trim();
    throw new ValidationError(
      "INVALID_STATE",
      `tmux ${args.join(" ")} failed (${String(result.status)})${detail ? `: ${detail}` : ""}`,
    );
  }
  return result.stdout ?? "";
}

export function composeDispatchMessage(input: {
  workerPromptPath: string;
  brief: Brief;
  helpersMode: string;
  reportPath: string;
}): string {
  const brief = createBrief(input.brief);
  return [
    "You are a lane worker.",
    "",
    `Read and follow this worker prompt first: ${input.workerPromptPath}`,
    `Helpers mode: ${input.helpersMode}`,
    `Write your worker report JSON to: ${input.reportPath}`,
    `Pinned profile: ${brief.profile.name} (${brief.profile.file}) sha256=${brief.profile.hash}`,
    "",
    "Brief:",
    JSON.stringify(brief, null, 2),
    "",
  ].join("\n");
}

function selectedLine(pane: string): string | undefined {
  const line = pane.split(/\r?\n/).find((candidate) => candidate.includes(SELECTED_MARKER));
  if (line === undefined) return undefined;
  return line
    .slice(line.indexOf(SELECTED_MARKER) + SELECTED_MARKER.length)
    .replace(/[│|]\s*$/, "")
    .trim();
}

function matchesModel(content: string | undefined, model: string): boolean {
  return content !== undefined && content.includes(model);
}

function matchesEffort(content: string | undefined, effort: string): boolean {
  if (content === undefined) return false;
  const value = content.trim().toLowerCase();
  const target = effort.trim().toLowerCase();
  return value === target || value.startsWith(`${target} `) || value.startsWith(`${target}(`);
}

function assertSafeSegment(value: string, field: string): string {
  if (!SAFE_SEGMENT.test(value)) {
    throw new ValidationError("INVALID_TYPE", `${field} must be a safe path segment; got "${value}"`);
  }
  return value;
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

  function killSession(session: string): void {
    try {
      tmux("kill-session", "-t", session);
    } catch {
      // Teardown is best effort; the session may already be gone.
    }
  }

  async function waitFor(
    session: string,
    predicate: (pane: string) => boolean,
    limitMs: number,
    message: string,
  ): Promise<string> {
    const deadline = now() + limitMs;
    for (;;) {
      const pane = tmux("capture-pane", "-t", session, "-p");
      if (predicate(pane)) return pane;
      if (now() >= deadline) throw new ValidationError("INVALID_STATE", message);
      await sleep(pollIntervalMs);
    }
  }

  function sendKey(session: string, key: string): void {
    tmux("send-keys", "-t", session, key);
  }

  function typeLiteral(session: string, text: string): void {
    tmux("send-keys", "-t", session, "-l", text);
  }

  async function chooseModel(session: string): Promise<void> {
    const model = worker.model;
    if (model === undefined) return;
    typeLiteral(session, "/model");
    sendKey(session, "Enter");
    await waitFor(
      session,
      (pane) => pane.includes(TMUX_MODEL_HINT),
      readyTimeoutMs,
      `worker session ${session}: /model picker did not open`,
    );
    let selected = matchesModel(selectedLine(tmux("capture-pane", "-t", session, "-p")), model);
    for (let step = 0; !selected && step < MAX_PICKER_STEPS; step += 1) {
      sendKey(session, "Down");
      await sleep(pollIntervalMs);
      selected = matchesModel(selectedLine(tmux("capture-pane", "-t", session, "-p")), model);
    }
    if (!selected) {
      throw new ValidationError("INVALID_STATE", `worker session ${session}: model "${model}" not found in /model picker`);
    }
    if (worker.effort !== undefined) {
      sendKey(session, "Tab");
      await waitFor(
        session,
        (pane) => pane.includes("Reasoning") && pane.includes(TMUX_REASONING_HINT),
        readyTimeoutMs,
        `worker session ${session}: reasoning picker did not open`,
      );
      const effort = worker.effort;
      let effortSelected = matchesEffort(selectedLine(tmux("capture-pane", "-t", session, "-p")), effort);
      for (let step = 0; !effortSelected && step < MAX_PICKER_STEPS; step += 1) {
        sendKey(session, "Down");
        await sleep(pollIntervalMs);
        effortSelected = matchesEffort(selectedLine(tmux("capture-pane", "-t", session, "-p")), effort);
      }
      if (!effortSelected) {
        throw new ValidationError("INVALID_STATE", `worker session ${session}: effort "${effort}" not found in reasoning picker`);
      }
      sendKey(session, "Enter");
      await waitFor(
        session,
        (pane) => pane.includes(TMUX_MODEL_HINT),
        readyTimeoutMs,
        `worker session ${session}: model picker did not return after saving effort`,
      );
    }
    sendKey(session, "Enter");
    const expectedStatus = worker.effort === undefined ? model : `${model} • ${worker.effort}`;
    await waitFor(
      session,
      (pane) => pane.includes(TMUX_READY_PROMPT) && pane.includes(expectedStatus),
      readyTimeoutMs,
      `worker session ${session}: status line does not show "${expectedStatus}"`,
    );
  }

  return {
    transport: "session",
    async dispatch(brief: Brief): Promise<DispatchHandle> {
      const parsed = createBrief(brief);
      const runId = assertSafeSegment(parsed.runId, "runId");
      const laneId = assertSafeSegment(parsed.laneId, "laneId");
      counter += 1;
      const safeLane = laneId.replace(/[^a-zA-Z0-9_-]/g, "-");
      const session = `${sessionPrefix}-${safeLane}-${counter}`;
      const runDir = join(root, REPORT_DIR, runId);
      const reportPath = `${REPORT_DIR}/${runId}/reports/${laneId}.json`;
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
          (pane) => pane.includes(TMUX_READY_PROMPT),
          readyTimeoutMs,
          `worker session ${session} did not show "${TMUX_READY_PROMPT}"`,
        );
        await chooseModel(session);
        tmux("load-buffer", "-b", `p-${session}`, dispatchFile);
        tmux("paste-buffer", "-p", "-b", `p-${session}`, "-t", session);
        sendKey(session, "Enter");
      } catch (error) {
        killSession(session);
        throw error;
      }
      sessions.set(session, { brief: parsed, session, reportPath, absReportPath });
      return Object.freeze({ transport: "session", laneId, sessionId: session });
    },
    async collect(handle: DispatchHandle): Promise<WorkerReport> {
      const raw = requireRecord(handle, "handle");
      requireEnum(raw.transport, "handle.transport", WORKER_TRANSPORTS);
      const sessionId = requireNonEmptyString(raw.sessionId, "handle.sessionId");
      const state = sessions.get(sessionId);
      if (state === undefined || state.brief.laneId !== raw.laneId) {
        throw new ValidationError("INVALID_STATE", `unknown worker session: ${sessionId}`);
      }
      const deadline = now() + timeoutMs;
      try {
        for (;;) {
          if (existsSync(state.absReportPath)) {
            try {
              return createWorkerReport(JSON.parse(readFileSync(state.absReportPath, "utf8")));
            } catch (error) {
              if (!(error instanceof SyntaxError)) throw error;
            }
          }
          if (now() >= deadline) {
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

export type { TmuxAdapterOptions as TmuxSessionAdapterOptions };
