/**
 * Tmux session adapter (`session` transport, tmux worker start). Runs a fresh
 * TUI in an isolated tmux server, selects model/effort with the /model picker,
 * pastes one dispatch message, waits for the worker report file and tears the
 * session down. One deadline covers startup, picker and collect.
 *
 * For helper mode `session`, collect also watches the lane's helper request
 * dir. Each request starts a fresh helper session in the lane worktree, waits
 * for its result JSON, checks git-visible worktree non-mutation and tears the
 * helper session down. The worker never starts helpers itself.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import type { DispatchHandle, WorkerAdapter } from "./adapter.js";
import { composeDispatchMessage } from "./dispatch-message.js";
import { requireEnum, requireNonEmptyString, requireRecord, ValidationError } from "./errors.js";
import type { HarnessBinding } from "./harness-binding.js";
import {
  composeHelperDispatch,
  helperErrorResult,
  helperExchangePaths,
  isHelperResult,
  isJudgeHelper,
  parseHelperBriefResult,
  parseHelperRequest,
  parseHelperResultText,
  worktreeSnapshot,
  type HelperExchangePaths,
  type HelperRequest,
} from "./helpers.js";
import { loadProfileFile } from "./profile-registry.js";
import { createBrief, createWorkerReport, type Brief, type WorkerReport } from "./report.js";
import { assertSafeSegment, runDirFor } from "./run-paths.js";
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
  isSessionReleased,
  matchesEffort,
  matchesModel,
  selectedLine,
  statusMatches,
} from "./tmux-tui.js";

const MAX_SESSION_RELEASED_RETRIES = 2;
const DISPATCH_SETTLE_CHECKS = 6;
const DEFAULT_HELPER_TIMEOUT_MS = 10 * 60_000;
const REQUEST_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const MAX_HELPER_ERROR_LENGTH = 500;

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
  readonly helperTimeoutMs?: number;
  readonly sessionPrefix?: string;
}

interface SessionState {
  readonly sessionId: string;
  readonly brief: Brief;
  readonly absReportPath: string;
  readonly deadline: number;
  readonly cwd: string;
  readonly exchange?: HelperExchangePaths;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function truncateError(message: string): string {
  return message.length > MAX_HELPER_ERROR_LENGTH ? `${message.slice(0, MAX_HELPER_ERROR_LENGTH)}...` : message;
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
  const helperTimeoutMs = options.helperTimeoutMs ?? Math.min(DEFAULT_HELPER_TIMEOUT_MS, timeoutMs);
  const workerPromptPath = options.workerPromptPath ?? DEFAULT_WORKER_PROMPT;
  const workerPromptAbs = isAbsolute(workerPromptPath) ? workerPromptPath : join(root, workerPromptPath);
  const sessionPrefix = options.sessionPrefix ?? "fb";
  const sessions = new Map<string, SessionState>();
  let counter = 0;
  let helperCounter = 0;

  const tmux = (...args: string[]): string => exec(["-L", socket, ...args]);
  const capture = (session: string): string => tmux("capture-pane", "-t", session, "-p");

  function killSession(session: string): void {
    try {
      tmux("kill-session", "-t", session);
    } catch {
      // Teardown is best effort; the session may already be gone.
    }
  }

  function assertSessionExists(session: string): void {
    try {
      tmux("has-session", "-t", `=${session}`);
    } catch {
      throw new ValidationError("INVALID_STATE", `session ${session} does not exist`);
    }
  }

  function sendKey(session: string, key: string): void {
    assertSessionExists(session);
    tmux("send-keys", "-t", session, key);
  }

  function sendLiteral(session: string, text: string): void {
    assertSessionExists(session);
    tmux("send-keys", "-t", session, "-l", text);
  }

  function pasteFile(session: string, buffer: string, file: string): void {
    assertSessionExists(session);
    tmux("load-buffer", "-b", buffer, file);
    tmux("paste-buffer", "-p", "-b", buffer, "-t", session);
  }

  async function submitDispatch(session: string, deadline: number, label: string): Promise<void> {
    sendKey(session, "Enter");
    let retries = 0;
    let quietChecks = 0;
    while (quietChecks < DISPATCH_SETTLE_CHECKS) {
      await sleep(pollIntervalMs);
      if (!isSessionReleased(capture(session))) {
        quietChecks += 1;
        continue;
      }
      quietChecks = 0;
      if (retries >= MAX_SESSION_RELEASED_RETRIES) {
        throw new ValidationError(
          "INVALID_STATE",
          `${label} ${session}: still shows released session after ${MAX_SESSION_RELEASED_RETRIES} retries`,
        );
      }
      if (now() >= deadline) {
        throw new ValidationError("INVALID_STATE", `${label} ${session}: timed out before dispatch started`);
      }
      retries += 1;
      sendKey(session, "Escape");
      await sleep(pollIntervalMs);
      sendKey(session, "Enter");
    }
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
    label: string,
  ): Promise<void> {
    for (const [key, steps] of [["Down", MAX_PICKER_STEPS], ["Up", MAX_PICKER_STEPS * 2]] as const) {
      for (let step = 0; step <= steps; step += 1) {
        if (match(selectedLine(capture(session)))) return;
        if (step === steps) break;
        if (now() >= deadline) {
          throw new ValidationError("INVALID_STATE", `${label} ${session}: timed out selecting ${description}`);
        }
        sendKey(session, key);
        await sleep(pollIntervalMs);
      }
    }
    throw new ValidationError("INVALID_STATE", `${label} ${session}: ${description} not found in picker`);
  }

  async function chooseModel(session: string, deadline: number, label: string): Promise<void> {
    const model = worker.model;
    if (model === undefined) return;
    sendLiteral(session, "/model");
    sendKey(session, "Enter");
    await waitFor(
      session,
      isModelMenu,
      windowDeadline(deadline),
      `${label} ${session}: /model picker did not open`,
    );
    await findOption(session, (content) => matchesModel(content, model), `model "${model}"`, deadline, label);
    if (worker.effort !== undefined) {
      const effort = worker.effort;
      sendKey(session, "Tab");
      await waitFor(
        session,
        isReasoningMenu,
        windowDeadline(deadline),
        `${label} ${session}: reasoning picker did not open`,
      );
      await findOption(session, (content) => matchesEffort(content, effort), `effort "${effort}"`, deadline, label);
      sendKey(session, "Enter");
      await waitFor(
        session,
        isModelMenu,
        windowDeadline(deadline),
        `${label} ${session}: model picker did not return after saving effort`,
      );
    }
    sendKey(session, "Enter");
    const expectedStatus = worker.effort === undefined ? model : `${model} • ${worker.effort}`;
    await waitFor(
      session,
      (pane) => statusMatches(pane, expectedStatus),
      windowDeadline(deadline),
      `${label} ${session}: status line does not show "${expectedStatus}"`,
    );
  }

  async function startSession(
    session: string,
    cwd: string,
    promptFile: string,
    deadline: number,
    label: string,
  ): Promise<void> {
    try {
      tmux("new-session", "-d", "-s", session, "-x", TMUX_COLS, "-y", TMUX_ROWS, "-c", cwd, worker.command);
      tmux("set-window-option", "-t", session, "automatic-rename", "off");
      tmux("set-window-option", "-t", session, "allow-rename", "off");
      await waitFor(
        session,
        isReadyPane,
        windowDeadline(deadline),
        `${label} ${session} did not show "${TMUX_READY_PROMPT}"`,
      );
      await chooseModel(session, deadline, label);
      pasteFile(session, `p-${session}`, promptFile);
      await submitDispatch(session, deadline, label);
    } catch (error) {
      killSession(session);
      throw error;
    }
  }

  function helperResultPath(exchange: HelperExchangePaths, requestId: string): string {
    return join(exchange.resultsDir, `${requestId}.json`);
  }

  function writeHelperError(filePath: string, message: string): void {
    try {
      writeFileSync(filePath, `${JSON.stringify(helperErrorResult(truncateError(message)), null, 2)}\n`);
    } catch {
      // Best effort: the worker will time out or report blocked without the error file.
    }
  }

  function readHelperResult(filePath: string, helper: string): Record<string, unknown> | undefined {
    if (!existsSync(filePath)) return undefined;
    let text: string;
    try {
      text = readFileSync(filePath, "utf8");
    } catch {
      return undefined;
    }
    if (!isJudgeHelper(helper)) return parseHelperBriefResult(text, helper);
    const parsed = parseHelperResultText(text);
    return parsed !== undefined && isHelperResult(parsed) ? parsed : undefined;
  }

  // The main repo copy is trusted; helper skills inside the worker worktree are not.
  function helperSkillPath(helper: string): string | undefined {
    const trusted = join(root, ".agents/skills", helper, "SKILL.md");
    return existsSync(trusted) ? trusted : undefined;
  }

  function allowedProfileHelpers(state: SessionState): readonly string[] | string {
    try {
      const profile = loadProfileFile(join(root, state.brief.profile.file), { relativeTo: root });
      if (profile.name !== state.brief.profile.name || profile.hash !== state.brief.profile.hash) {
        return "profile reference hash does not match the installed profile";
      }
      return profile.helpers;
    } catch (error) {
      return `cannot load pinned profile ${state.brief.profile.file}: ${errorMessage(error)}`;
    }
  }

  async function runHelperRequest(
    state: SessionState,
    request: HelperRequest,
    requestId: string,
  ): Promise<void> {
    const exchange = state.exchange;
    if (exchange === undefined) return;
    const resultPath = helperResultPath(exchange, requestId);
    const allowed = allowedProfileHelpers(state);
    if (typeof allowed === "string") {
      writeHelperError(resultPath, allowed);
      return;
    }
    if (!allowed.includes(request.helper)) {
      writeHelperError(resultPath, `helper "${request.helper}" is not allowed by profile ${state.brief.profile.name}`);
      return;
    }
    // A result that exists before the helper starts was not produced by the helper.
    if (existsSync(resultPath)) {
      writeHelperError(resultPath, "helper result already existed before the helper started; request rejected");
      return;
    }
    const skillPath = helperSkillPath(request.helper);
    if (skillPath === undefined) {
      writeHelperError(resultPath, `helper skill not installed in the main repo: .agents/skills/${request.helper}/SKILL.md`);
      return;
    }
    const verdictPath = join(exchange.verdictsDir, `${requestId}.raw`);
    if (existsSync(verdictPath)) {
      try {
        unlinkSync(verdictPath);
      } catch {
        writeHelperError(resultPath, "cannot clear stale helper verdict file");
        return;
      }
    }
    helperCounter += 1;
    const helperSession = `${state.sessionId}-h-${helperCounter}`;
    const dispatchFile = join(exchange.dispatchesDir, `${requestId}.md`);
    writeFileSync(
      dispatchFile,
      composeHelperDispatch({
        helper: request.helper,
        skillPath,
        resultPath: verdictPath,
        prompt: request.prompt,
        brief: state.brief,
      }),
    );
    const before = worktreeSnapshot(state.cwd);
    const helperDeadline = Math.min(state.deadline, now() + helperTimeoutMs);
    let briefSize = -1;
    try {
      await startSession(helperSession, state.cwd, dispatchFile, helperDeadline, "helper session");
      for (;;) {
        let helperResult: Record<string, unknown> | undefined;
        if (isJudgeHelper(request.helper)) {
          helperResult = readHelperResult(verdictPath, request.helper);
        } else {
          // A free-form brief has no JSON parse to reject a partial write; wait for a stable size.
          let size = 0;
          try {
            size = statSync(verdictPath).size;
          } catch {
            size = 0;
          }
          if (size > 0 && size === briefSize) helperResult = readHelperResult(verdictPath, request.helper);
          briefSize = size;
        }
        if (helperResult !== undefined) {
          const after = worktreeSnapshot(state.cwd);
          if (before !== undefined && after !== undefined && before !== after) {
            writeHelperError(resultPath, `helper "${request.helper}" modified the worktree; result discarded`);
          } else {
            writeFileSync(resultPath, `${JSON.stringify(helperResult)}\n`);
          }
          return;
        }
        if (now() >= helperDeadline) {
          writeHelperError(resultPath, `helper session timed out waiting for ${request.helper} result`);
          return;
        }
        await sleep(pollIntervalMs);
      }
    } catch (error) {
      writeHelperError(resultPath, errorMessage(error));
    } finally {
      killSession(helperSession);
    }
  }

  async function processHelperRequests(
    state: SessionState,
    handled: Set<string>,
    pendingSizes: Map<string, number>,
  ): Promise<void> {
    const exchange = state.exchange;
    if (exchange === undefined || !existsSync(exchange.requestsDir)) return;
    let entries: string[];
    try {
      entries = readdirSync(exchange.requestsDir);
    } catch {
      return;
    }
    for (const entry of entries.sort()) {
      if (!entry.endsWith(".json")) continue;
      const requestId = entry.slice(0, -".json".length);
      if (handled.has(requestId)) continue;
      if (!REQUEST_ID_PATTERN.test(requestId)) {
        handled.add(requestId);
        continue;
      }
      const requestPath = join(exchange.requestsDir, entry);
      let raw: unknown;
      try {
        raw = JSON.parse(readFileSync(requestPath, "utf8"));
      } catch {
        // The worker may still be writing this file; retry on the next poll.
        continue;
      }
      let request: HelperRequest;
      try {
        request = parseHelperRequest(raw);
      } catch (error) {
        // Wait until the file size is stable twice, so a partial non-atomic write is not rejected.
        let size = -1;
        try {
          size = statSync(requestPath).size;
        } catch {
          continue;
        }
        if (pendingSizes.get(entry) === size) {
          handled.add(requestId);
          pendingSizes.delete(entry);
          writeHelperError(helperResultPath(exchange, requestId), errorMessage(error));
        } else {
          pendingSizes.set(entry, size);
        }
        continue;
      }
      handled.add(requestId);
      pendingSizes.delete(entry);
      await runHelperRequest(state, request, requestId);
    }
  }

  return {
    transport: "session",
    helperExchange: true,
    async dispatch(brief: Brief): Promise<DispatchHandle> {
      const parsed = createBrief(brief);
      const runId = assertSafeSegment(parsed.runId, "runId");
      const laneId = assertSafeSegment(parsed.laneId, "laneId");
      const deadline = now() + timeoutMs;
      counter += 1;
      const safeLane = laneId.replace(/[^a-zA-Z0-9_-]/g, "-");
      const session = `${sessionPrefix}-${safeLane}-${counter}`;
      const runDir = runDirFor(root, runId);
      const absReportPath = join(runDir, "reports", `${laneId}.json`);
      const cwd = parsed.worktreePath === undefined ? root : resolve(parsed.worktreePath);
      const exchange = binding.helpers.mode === "session" ? helperExchangePaths(runDir, laneId) : undefined;
      mkdirSync(join(runDir, "reports"), { recursive: true });
      mkdirSync(join(runDir, "dispatches"), { recursive: true });
      if (exchange !== undefined) {
        for (const dir of [exchange.requestsDir, exchange.resultsDir, exchange.dispatchesDir, exchange.verdictsDir]) {
          mkdirSync(dir, { recursive: true });
        }
      }
      const dispatchFile = join(runDir, "dispatches", `${laneId}.md`);
      writeFileSync(
        dispatchFile,
        composeDispatchMessage({
          workerPromptPath: workerPromptAbs,
          brief: parsed,
          helpersMode: binding.helpers.mode,
          reportPath: absReportPath,
          ...(exchange === undefined
            ? {}
            : { helperExchange: { requestsDir: exchange.requestsDir, resultsDir: exchange.resultsDir } }),
        }),
      );
      await startSession(session, cwd, dispatchFile, deadline, "worker session");
      sessions.set(session, {
        sessionId: session,
        brief: parsed,
        absReportPath,
        deadline,
        cwd,
        ...(exchange === undefined ? {} : { exchange }),
      });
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
      const handledRequests = new Set<string>();
      const pendingRequestSizes = new Map<string, number>();
      try {
        for (;;) {
          await processHelperRequests(state, handledRequests, pendingRequestSizes);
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
              `worker session ${sessionId} timed out waiting for report ${state.absReportPath} after ${binding.timeoutMinutes} minutes`,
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
