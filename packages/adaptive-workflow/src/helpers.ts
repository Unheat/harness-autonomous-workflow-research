/**
 * File exchange for helper mode `session`: a lane worker writes one helper
 * request JSON, the adapter runs a fresh read-only helper session, and the
 * verdict JSON comes back at the same file name. This lets a harness with no
 * helper tool (Freebuff CLI) still run independent judges.
 */

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { isRecord, requireNonEmptyString, requireRecord, ValidationError } from "./errors.js";
import { sha256Hex } from "./hash.js";
import type { Brief } from "./report.js";

export const HELPER_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export interface HelperRequest {
  readonly helper: string;
  readonly prompt: string;
}

export interface HelperExchangePaths {
  readonly rootDir: string;
  readonly requestsDir: string;
  readonly resultsDir: string;
  readonly dispatchesDir: string;
  readonly verdictsDir: string;
}

export interface HelperExchange {
  readonly requestsDir: string;
  readonly resultsDir: string;
}

export function helperExchangePaths(runDir: string, laneId: string): HelperExchangePaths {
  const rootDir = join(runDir, "helpers", laneId);
  return Object.freeze({
    rootDir,
    requestsDir: join(rootDir, "requests"),
    resultsDir: join(rootDir, "results"),
    dispatchesDir: join(rootDir, "dispatches"),
    verdictsDir: join(rootDir, "verdicts"),
  });
}

export interface HelperGateVerdict {
  readonly gate: string;
  readonly helper: string;
  readonly requestFile: string;
  readonly resultFile: string;
  readonly verdict: "accept" | "reject" | "missing" | "error";
  readonly summary: string;
  readonly verdictJson?: string;
  readonly verdictSha256?: string;
}

export interface HelperGateEvaluation {
  readonly verdicts: readonly HelperGateVerdict[];
  readonly accepted: boolean;
}

/** Evaluate the latest request/result for each profile gate helper (`judge-<gate>`). */
export function evaluateHelperGates(input: {
  readonly runDir: string;
  readonly laneId: string;
  readonly gates: readonly string[];
  readonly helpers: readonly string[];
}): HelperGateEvaluation {
  const exchange = helperExchangePaths(input.runDir, input.laneId);
  const requests: { readonly id: string; readonly helper: string; readonly file: string; readonly mtimeMs: number }[] = [];
  if (existsSync(exchange.requestsDir)) {
    for (const entry of readdirSync(exchange.requestsDir).sort()) {
      if (!entry.endsWith(".json")) continue;
      const filePath = join(exchange.requestsDir, entry);
      let raw: unknown;
      try {
        raw = JSON.parse(readFileSync(filePath, "utf8"));
      } catch {
        continue;
      }
      let request: HelperRequest;
      try {
        request = parseHelperRequest(raw);
      } catch {
        continue;
      }
      let mtimeMs = 0;
      try {
        mtimeMs = statSync(filePath).mtimeMs;
      } catch {
        mtimeMs = 0;
      }
      requests.push({ id: entry.slice(0, -".json".length), helper: request.helper, file: entry, mtimeMs });
    }
  }
  const verdicts: HelperGateVerdict[] = [];
  for (const gate of input.gates) {
    const helper = `judge-${gate}`;
    if (!input.helpers.includes(helper)) {
      verdicts.push({
        gate,
        helper,
        requestFile: "",
        resultFile: "",
        verdict: "missing",
        summary: `profile does not list helper ${helper}`,
      });
      continue;
    }
    const matching = requests
      .filter((request) => request.helper === helper)
      .sort((a, b) => a.mtimeMs - b.mtimeMs || a.id.localeCompare(b.id));
    const last = matching[matching.length - 1];
    if (last === undefined) {
      verdicts.push({
        gate,
        helper,
        requestFile: "",
        resultFile: "",
        verdict: "missing",
        summary: `no ${helper} request found`,
      });
      continue;
    }
    const resultRel = `results/${last.id}.json`;
    const resultAbs = join(exchange.resultsDir, `${last.id}.json`);
    if (!existsSync(resultAbs)) {
      verdicts.push({
        gate,
        helper,
        requestFile: last.file,
        resultFile: resultRel,
        verdict: "missing",
        summary: `no ${helper} verdict for request ${last.file}`,
      });
      continue;
    }
    let text: string;
    try {
      text = readFileSync(resultAbs, "utf8");
    } catch {
      verdicts.push({
        gate,
        helper,
        requestFile: last.file,
        resultFile: resultRel,
        verdict: "error",
        summary: "cannot read verdict file",
      });
      continue;
    }
    const parsed = parseHelperResultText(text);
    if (parsed === undefined || !isHelperResult(parsed)) {
      verdicts.push({
        gate,
        helper,
        requestFile: last.file,
        resultFile: resultRel,
        verdict: "error",
        summary: "verdict file is not valid helper JSON",
      });
      continue;
    }
    if (typeof parsed.error === "string") {
      verdicts.push({
        gate,
        helper,
        requestFile: last.file,
        resultFile: resultRel,
        verdict: "error",
        summary: parsed.error,
      });
      continue;
    }
    const verdict = parsed.verdict === "accept" ? "accept" : "reject";
    const feedback = typeof parsed.feedback === "string" ? parsed.feedback.trim() : "";
    verdicts.push({
      gate,
      helper,
      requestFile: last.file,
      resultFile: resultRel,
      verdict,
      summary: feedback.length > 0 ? feedback : `verdict ${verdict}`,
      verdictJson: JSON.stringify(parsed),
      verdictSha256: sha256Hex(text),
    });
  }
  return Object.freeze({ verdicts: Object.freeze(verdicts), accepted: verdicts.every((v) => v.verdict === "accept") });
}

export function parseHelperRequest(input: unknown): HelperRequest {
  const raw = requireRecord(input, "helperRequest");
  const helper = requireNonEmptyString(raw.helper, "helperRequest.helper");
  if (!HELPER_NAME_PATTERN.test(helper)) {
    throw new ValidationError("INVALID_TYPE", `helperRequest.helper must be kebab-case; got "${helper}"`);
  }
  const prompt = requireNonEmptyString(raw.prompt, "helperRequest.prompt");
  return Object.freeze({ helper, prompt });
}

/** Gate helpers are `judge-<gate>`; every other helper returns a free-form brief. */
export function isJudgeHelper(helper: string): boolean {
  return helper.startsWith("judge-");
}

export function composeHelperDispatch(input: {
  readonly helper: string;
  readonly skillPath: string;
  readonly resultPath: string;
  readonly prompt: string;
  readonly brief: Brief;
}): string {
  const contract = isJudgeHelper(input.helper)
    ? [
        `Write the final JSON verdict (no Markdown fences) to: ${input.resultPath}`,
        'The JSON must contain a "verdict" field set to "accept" or "reject". Do not write any other file. Do not start another session or helper.',
      ]
    : [
        `Write your brief to: ${input.resultPath}`,
        "Write plain Markdown (or JSON) with findings, recommended approach, tradeoffs and cited sources. No verdict or fixed schema is required. Do not write any other file. Do not start another session or helper.",
      ];
  return [
    `You are a read-only helper: ${input.helper}.`,
    "",
    `Read and follow this helper skill first: ${input.skillPath}`,
    "Do not modify any repository file or the worktree. You may write only the result file named below.",
    ...contract,
    "",
    "Lane brief:",
    JSON.stringify(input.brief, null, 2),
    "",
    "Request from the lane worker:",
    input.prompt,
    "",
  ].join("\n");
}

/** Extract a JSON object from raw text; accepts bare JSON and one fenced block. */
export function parseHelperResultText(text: string): Record<string, unknown> | undefined {
  const trimmed = text.trim();
  if (trimmed.length === 0) return undefined;
  const candidates = [trimmed];
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1] !== undefined) candidates.push(fenced[1].trim());
  const first = trimmed.indexOf("{");
  const last = trimmed.lastIndexOf("}");
  if (first !== -1 && last > first) candidates.push(trimmed.slice(first, last + 1));
  for (const candidate of candidates) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(candidate);
    } catch {
      continue;
    }
    if (isRecord(parsed)) return parsed;
  }
  return undefined;
}

export function isHelperResult(record: Record<string, unknown>): boolean {
  if (typeof record.error === "string" && record.error.trim().length > 0) return true;
  return record.verdict === "accept" || record.verdict === "reject";
}

/**
 * Parse a non-judge helper result. Research helpers are free-form: any
 * non-empty text is a valid brief, and only an explicit JSON `error` object
 * is treated as an error.
 */
export function parseHelperBriefResult(text: string, helper: string): Record<string, unknown> | undefined {
  const trimmed = text.trim();
  if (trimmed.length === 0) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    parsed = undefined;
  }
  if (isRecord(parsed) && typeof parsed.error === "string" && parsed.error.trim().length > 0) {
    return helperErrorResult(parsed.error.trim());
  }
  return Object.freeze({ helper, brief: trimmed });
}

export function helperErrorResult(message: string): { readonly error: string } {
  return Object.freeze({ error: message });
}

/**
 * Git-visible worktree snapshot for the helper non-mutation check. Returns
 * undefined when the directory is not a git worktree (unit-test fixtures).
 */
export function worktreeSnapshot(cwd: string): string | undefined {
  const status = spawnSync(
    "git",
    ["-C", cwd, "status", "--porcelain=v1", "--untracked-files=all", "--ignored=matching"],
    { encoding: "utf8" },
  );
  if (status.error || status.status !== 0) return undefined;
  const head = spawnSync("git", ["-C", cwd, "rev-parse", "HEAD"], { encoding: "utf8" });
  if (head.error || head.status !== 0) return undefined;
  return `${head.stdout.trim()}\n${status.stdout}`;
}
