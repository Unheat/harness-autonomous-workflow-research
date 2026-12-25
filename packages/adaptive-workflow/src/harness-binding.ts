/**
 * Harness binding config: one YAML file per harness declares only the chief
 * (orchestrator), the worker and how a worker starts. The caller selects one
 * file by explicit id; nothing is auto-detected.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";
import { WORKER_TRANSPORTS } from "./adapter.js";
import { deepFreeze } from "./contracts.js";
import {
  isRecord,
  requireArrayOfStrings,
  requireEnum,
  requireNonEmptyString,
  requireRecord,
  ValidationError,
} from "./errors.js";

export const ORCHESTRATE_HARNESSES_DIR = ".agents/skills/orchestrate/harnesses";
export const HARNESS_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const WORKER_STARTS = ["tmux", "cli", "thread"] as const;
export type WorkerStart = (typeof WORKER_STARTS)[number];
const SESSION_WORKER_STARTS = ["tmux", "cli"] as const;
const ACCOUNT_WORKER_STARTS = ["thread"] as const;

export const BRIEF_MODES = ["paste", "stdin", "message"] as const;
export type BriefMode = (typeof BRIEF_MODES)[number];

export const COLLECT_MODES = ["report-file", "stdout"] as const;
export type CollectMode = (typeof COLLECT_MODES)[number];

export const HELPER_MODES = ["subagent", "registry", "session", "inline"] as const;
export type HelperMode = (typeof HELPER_MODES)[number];

export const ORCHESTRATOR_WHERE = ["current-session", "account"] as const;
export type OrchestratorWhere = (typeof ORCHESTRATOR_WHERE)[number];

export type BindingTransport = "session" | "account";

export type OrchestratorBinding =
  | { readonly where: "current-session" }
  | { readonly where: "account"; readonly handle: string };

export interface WorkerBinding {
  readonly start?: WorkerStart;
  readonly command?: string;
  readonly model?: string;
  readonly effort?: string;
  readonly handles?: readonly string[];
  readonly brief: BriefMode;
  readonly collect: CollectMode;
}

export interface HarnessBinding {
  readonly id: string;
  readonly transport: BindingTransport;
  readonly orchestrator: OrchestratorBinding;
  readonly worker: WorkerBinding;
  readonly helpers: { readonly mode: HelperMode };
  readonly timeoutMinutes: number;
}

export interface BindingLoadOptions {
  readonly root?: string;
  readonly dir?: string;
}

function rejectUnknownKeys(raw: Record<string, unknown>, allowed: readonly string[], context: string): void {
  for (const key of Object.keys(raw)) {
    if (!allowed.includes(key)) {
      throw new ValidationError("INVALID_TYPE", `${context}: unknown field "${key}"`);
    }
  }
}

function parseOrchestrator(value: unknown): OrchestratorBinding {
  const raw = requireRecord(value, "orchestrator");
  const where = requireEnum(raw.where, "orchestrator.where", ORCHESTRATOR_WHERE);
  if (where === "current-session") {
    rejectUnknownKeys(raw, ["where"], "orchestrator");
    return deepFreeze({ where });
  }
  rejectUnknownKeys(raw, ["where", "handle"], "orchestrator");
  return deepFreeze({ where, handle: requireNonEmptyString(raw.handle, "orchestrator.handle") });
}

function parseWorkerSession(raw: Record<string, unknown>): WorkerBinding {
  rejectUnknownKeys(raw, ["start", "command", "model", "effort", "brief", "collect"], "worker");
  const start = requireEnum(raw.start, "worker.start", SESSION_WORKER_STARTS);
  const command = requireNonEmptyString(raw.command, "worker.command");
  const brief = requireEnum(raw.brief, "worker.brief", BRIEF_MODES);
  const collect = requireEnum(raw.collect, "worker.collect", COLLECT_MODES);
  const expectedBrief = start === "tmux" ? "paste" : "stdin";
  if (brief !== expectedBrief) {
    throw new ValidationError(
      "INVALID_STATE",
      `worker.brief must be "${expectedBrief}" for worker.start "${start}"; got "${brief}"`,
    );
  }
  const expectedCollect = start === "tmux" ? "report-file" : "stdout";
  if (collect !== expectedCollect) {
    throw new ValidationError(
      "INVALID_STATE",
      `worker.collect must be "${expectedCollect}" for worker.start "${start}"; got "${collect}"`,
    );
  }
  const model = raw.model === undefined ? undefined : requireNonEmptyString(raw.model, "worker.model");
  const effort = raw.effort === undefined ? undefined : requireNonEmptyString(raw.effort, "worker.effort");
  if (effort !== undefined && model === undefined) {
    throw new ValidationError("INVALID_STATE", "worker.effort requires worker.model");
  }
  return deepFreeze({
    start,
    command,
    ...(model === undefined ? {} : { model }),
    ...(effort === undefined ? {} : { effort }),
    brief,
    collect,
  });
}

function parseWorkerAccount(raw: Record<string, unknown>): WorkerBinding {
  rejectUnknownKeys(raw, ["handles", "start", "brief", "collect"], "worker");
  const brief = requireEnum(raw.brief, "worker.brief", BRIEF_MODES);
  if (brief !== "message") {
    throw new ValidationError("INVALID_STATE", `worker.brief must be "message" for transport "account"; got "${brief}"`);
  }
  const collect = requireEnum(raw.collect, "worker.collect", COLLECT_MODES);
  if (collect !== "report-file") {
    throw new ValidationError(
      "INVALID_STATE",
      `worker.collect must be "report-file" for transport "account"; got "${collect}"`,
    );
  }
  if (raw.start !== undefined) {
    if (raw.handles !== undefined) {
      throw new ValidationError(
        "INVALID_STATE",
        'worker.handles cannot be used with worker.start "thread"; use one or the other',
      );
    }
    const start = requireEnum(raw.start, "worker.start", ACCOUNT_WORKER_STARTS);
    return deepFreeze({ start, brief, collect });
  }
  const handles = requireArrayOfStrings(raw.handles, "worker.handles", { minItems: 1 });
  return deepFreeze({ handles, brief, collect });
}

export function createHarnessBinding(
  input: unknown,
  options: { expectedId?: string } = {},
): HarnessBinding {
  const raw = requireRecord(input, "harnessBinding");
  rejectUnknownKeys(raw, ["id", "transport", "orchestrator", "worker", "helpers", "timeoutMinutes"], "binding");
  const id = requireNonEmptyString(raw.id, "id");
  if (!HARNESS_ID_PATTERN.test(id)) {
    throw new ValidationError("INVALID_TYPE", `id must be kebab-case; got "${id}"`);
  }
  if (options.expectedId !== undefined && id !== options.expectedId) {
    throw new ValidationError("INVALID_STATE", `binding id "${id}" must match file name "${options.expectedId}.yaml"`);
  }
  const transport = requireEnum(raw.transport, "transport", WORKER_TRANSPORTS);
  if (transport === "subagent" || transport === "inline") {
    throw new ValidationError(
      "INVALID_ENUM",
      `transport "${transport}" is not a worker binding; use "session" or "account"`,
    );
  }
  const orchestrator = parseOrchestrator(raw.orchestrator);
  const workerRaw = requireRecord(raw.worker, "worker");
  const worker = transport === "session" ? parseWorkerSession(workerRaw) : parseWorkerAccount(workerRaw);
  const helpersRaw = requireRecord(raw.helpers, "helpers");
  rejectUnknownKeys(helpersRaw, ["mode"], "helpers");
  const mode = requireEnum(helpersRaw.mode, "helpers.mode", HELPER_MODES);
  const timeoutMinutes = raw.timeoutMinutes;
  if (typeof timeoutMinutes !== "number" || !Number.isFinite(timeoutMinutes) || timeoutMinutes <= 0) {
    throw new ValidationError("INVALID_STATE", "timeoutMinutes must be a positive number");
  }
  return deepFreeze({
    id,
    transport,
    orchestrator,
    worker,
    helpers: { mode },
    timeoutMinutes,
  });
}

export function parseHarnessBindingYaml(text: string, options: { id: string }): HarnessBinding {
  let parsed: unknown;
  try {
    parsed = parseYaml(text);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new ValidationError("INVALID_TYPE", `harness binding ${options.id}: invalid YAML: ${message}`);
  }
  if (!isRecord(parsed)) {
    throw new ValidationError("INVALID_TYPE", `harness binding ${options.id}: YAML must be a mapping`);
  }
  return createHarnessBinding(parsed, { expectedId: options.id });
}

function parseHarnessId(harnessId: string): string {
  const id = requireNonEmptyString(harnessId, "harnessId");
  if (!HARNESS_ID_PATTERN.test(id)) {
    throw new ValidationError("INVALID_TYPE", `harness id must be kebab-case; got "${id}"`);
  }
  return id;
}

/** Repo-relative path for one binding, used when a default-layout path is recorded. */
export function harnessBindingRelPath(harnessId: string): string {
  return `${ORCHESTRATE_HARNESSES_DIR}/${parseHarnessId(harnessId)}.yaml`;
}

/** Resolve the exact file a load would read for this id (default or custom dir). */
export function resolveHarnessBindingFile(harnessId: string, options: BindingLoadOptions = {}): string {
  const id = parseHarnessId(harnessId);
  const root = options.root ?? process.cwd();
  const dir = options.dir ?? join(root, ORCHESTRATE_HARNESSES_DIR);
  return join(dir, `${id}.yaml`);
}

/** Load exactly one binding by explicit id. Missing file or bad id is an error. */
export function loadHarnessBinding(harnessId: string, options: BindingLoadOptions = {}): HarnessBinding {
  const id = parseHarnessId(harnessId);
  const filePath = resolveHarnessBindingFile(id, options);
  let text: string;
  try {
    text = readFileSync(filePath, "utf8");
  } catch {
    throw new ValidationError("INVALID_STATE", `harness binding "${id}" not found at ${filePath}`);
  }
  return parseHarnessBindingYaml(text, { id });
}
