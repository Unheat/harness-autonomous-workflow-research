/**
 * Frozen eval bundle checks: manifest hashes, schema, provenance and leakage.
 * A bundle is verified before any scoring; any edit changes the manifest.
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

export interface PlannerIssueComment {
  readonly author: string;
  readonly created_at: string;
  readonly body: string;
}

export interface PlannerIssue {
  readonly number: number;
  readonly title: string;
  readonly author: string;
  readonly created_at: string;
  readonly state_at_cutoff: string;
  readonly labels: readonly string[];
  readonly body: string;
  readonly comments: readonly PlannerIssueComment[];
}

export interface PlannerCase {
  readonly id: string;
  readonly split: "dev" | "test";
  readonly repo: string;
  readonly base_commit: string;
  readonly cutoff: string;
  readonly issue: PlannerIssue;
}

export interface PlannerLabelPr {
  readonly number: number;
  readonly title: string;
  readonly url: string;
  readonly created_at: string;
  readonly merged_at: string;
  readonly merge_commit: string;
  readonly base_ref: string;
  readonly files: readonly string[];
}

export interface PlannerLabel {
  readonly split: "dev" | "test";
  readonly kind: "observed-one-pr" | "split-proven";
  readonly gold_split: boolean;
  readonly parallel_gold: boolean;
  readonly disjoint_files: boolean;
  readonly merged_separately: boolean;
  readonly overlapping_files: readonly string[];
  readonly issue_number: number;
  readonly prs: readonly PlannerLabelPr[];
  readonly base_commit: string;
  readonly base_sha_differs_from_pr_base: boolean;
  readonly evidence_url: string;
  readonly label_source: string;
  readonly labeled_by: string;
  readonly labeled_at: string;
}

export interface PlannerMeta {
  readonly schema: string;
  readonly frozen_at: string;
  readonly repo: string;
  readonly dev_test_split: { readonly test: readonly string[]; readonly dev: readonly string[] };
  readonly counts: Readonly<Record<string, number>>;
  readonly leakage_control: Readonly<Record<string, unknown>>;
  readonly limits: readonly string[];
  readonly [key: string]: unknown;
}

export interface PlannerBundle {
  readonly dir: string;
  readonly manifest: readonly { readonly file: string; readonly sha256: string }[];
  readonly cases: readonly PlannerCase[];
  readonly labels: Readonly<Record<string, PlannerLabel>>;
  readonly meta: PlannerMeta;
}

export interface ManifestCheck {
  readonly ok: boolean;
  readonly files: readonly { readonly file: string; readonly expected: string; readonly actual: string | null; readonly ok: boolean }[];
  readonly errors: readonly string[];
}

const MANIFEST_NAME = "manifest.sha256";
const SHA256_RE = /^[0-9a-f]{64}$/;
const COMMIT_RE = /^[0-9a-f]{40}$/;
const MANIFEST_LINE_RE = /^([0-9a-f]{64})\s+\*?(\S+)$/;

export function sha256Hex(content: string | Uint8Array): string {
  return createHash("sha256").update(content).digest("hex");
}

export function sha256File(path: string): string {
  return sha256Hex(readFileSync(path));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function stringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

export function readManifest(dir: string): { readonly manifest: readonly { readonly file: string; readonly sha256: string }[]; readonly errors: readonly string[] } {
  const manifestPath = join(dir, MANIFEST_NAME);
  if (!existsSync(manifestPath)) {
    return { manifest: [], errors: [`${MANIFEST_NAME} is missing in ${dir}`] };
  }
  const errors: string[] = [];
  const manifest: { file: string; sha256: string }[] = [];
  const lines = readFileSync(manifestPath, "utf8").split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (lines.length === 0) errors.push(`${MANIFEST_NAME} is empty`);
  for (const line of lines) {
    const match = MANIFEST_LINE_RE.exec(line);
    if (!match) {
      errors.push(`${MANIFEST_NAME} has an invalid line: ${line}`);
      continue;
    }
    const [, sha256, file] = match;
    if (file!.includes("/") || file!.includes("..")) {
      errors.push(`${MANIFEST_NAME} names a nested or unsafe path: ${file}`);
      continue;
    }
    if (manifest.some((entry) => entry.file === file)) {
      errors.push(`${MANIFEST_NAME} lists ${file} twice`);
      continue;
    }
    manifest.push({ file: file!, sha256: sha256! });
  }
  return { manifest, errors };
}

export function verifyManifest(dir: string): ManifestCheck {
  const { manifest, errors: manifestErrors } = readManifest(dir);
  const errors = [...manifestErrors];
  const files = manifest.map((entry) => {
    const path = join(dir, entry.file);
    const actual = existsSync(path) ? sha256File(path) : null;
    const ok = actual === entry.sha256;
    if (actual === null) errors.push(`${entry.file} is listed in ${MANIFEST_NAME} but missing`);
    else if (!ok) errors.push(`${entry.file} sha256 mismatch: manifest ${entry.sha256}, actual ${actual}`);
    return { file: entry.file, expected: entry.sha256, actual, ok };
  });
  if (existsSync(dir)) {
    const listed = new Set([MANIFEST_NAME, ...manifest.map((entry) => entry.file)]);
    for (const name of readdirSync(dir)) {
      if (!listed.has(name)) errors.push(`unlisted file in bundle: ${name}`);
    }
  } else {
    errors.push(`bundle directory does not exist: ${dir}`);
  }
  for (const required of ["cases.json", "labels.json", "meta.json"]) {
    if (!manifest.some((entry) => entry.file === required)) errors.push(`${MANIFEST_NAME} does not list ${required}`);
  }
  return { ok: errors.length === 0, files, errors };
}

function normalizeTitle(title: string): string {
  return title.replace(/`/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

export function snapshotText(issue: PlannerIssue): string {
  return [issue.title, issue.body, ...issue.comments.map((comment) => comment.body)].join("\n");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function findLeaks(issue: PlannerIssue, label: PlannerLabel): string[] {
  const leaks: string[] = [];
  const text = snapshotText(issue);
  const normalized = normalizeTitle(text);
  for (const pr of label.prs) {
    const pullRef = new RegExp(`pull/${pr.number}\\b`);
    if (pullRef.test(text)) leaks.push(`PR #${pr.number} link remains in the issue snapshot`);
    const hashRef = new RegExp(`#${escapeRegExp(String(pr.number))}\\b`);
    if (hashRef.test(text)) leaks.push(`PR #${pr.number} number remains in the issue snapshot`);
    const title = normalizeTitle(pr.title);
    if (title.length >= 12 && normalized.includes(title)) {
      leaks.push(`PR #${pr.number} title remains in the issue snapshot`);
    }
  }
  return leaks;
}

function parseIssue(raw: unknown, caseId: string, errors: string[]): PlannerIssue | null {
  if (!isRecord(raw)) {
    errors.push(`${caseId}: issue must be an object`);
    return null;
  }
  if (!Number.isInteger(raw.number) || (raw.number as number) <= 0) errors.push(`${caseId}: issue.number must be a positive integer`);
  if (!nonEmptyString(raw.title)) errors.push(`${caseId}: issue.title is required`);
  if (!nonEmptyString(raw.author)) errors.push(`${caseId}: issue.author is required`);
  if (!nonEmptyString(raw.created_at)) errors.push(`${caseId}: issue.created_at is required`);
  if (raw.state_at_cutoff !== "open" && raw.state_at_cutoff !== "closed") errors.push(`${caseId}: issue.state_at_cutoff must be open or closed`);
  if (!stringArray(raw.labels)) errors.push(`${caseId}: issue.labels must be a string array`);
  if (typeof raw.body !== "string") errors.push(`${caseId}: issue.body must be a string`);
  if (!Array.isArray(raw.comments)) {
    errors.push(`${caseId}: issue.comments must be an array`);
  } else {
    raw.comments.forEach((comment, index) => {
      if (!isRecord(comment) || !nonEmptyString(comment.author) || !nonEmptyString(comment.created_at) || typeof comment.body !== "string") {
        errors.push(`${caseId}: issue.comments[${index}] needs author, created_at and body`);
      }
    });
  }
  if (errors.some((error) => error.startsWith(`${caseId}:`))) return null;
  return raw as unknown as PlannerIssue;
}

function parseLabelPr(raw: unknown, caseId: string, errors: string[]): PlannerLabelPr | null {
  if (!isRecord(raw)) {
    errors.push(`${caseId}: label pr must be an object`);
    return null;
  }
  if (!Number.isInteger(raw.number) || (raw.number as number) <= 0) errors.push(`${caseId}: pr.number must be a positive integer`);
  if (!nonEmptyString(raw.title)) errors.push(`${caseId}: pr.title is required`);
  if (!nonEmptyString(raw.url)) errors.push(`${caseId}: pr.url is required`);
  if (!nonEmptyString(raw.created_at)) errors.push(`${caseId}: pr.created_at is required`);
  if (!nonEmptyString(raw.merged_at)) errors.push(`${caseId}: pr.merged_at is required`);
  if (!COMMIT_RE.test(String(raw.merge_commit))) errors.push(`${caseId}: pr.merge_commit must be a 40-char commit`);
  if (!nonEmptyString(raw.base_ref)) errors.push(`${caseId}: pr.base_ref is required`);
  if (!stringArray(raw.files) || raw.files.length === 0) errors.push(`${caseId}: pr.files must be a non-empty string array`);
  if (nonEmptyString(raw.merged_at) && !raw.merged_at.startsWith("2026-")) {
    errors.push(`${caseId}: PR #${String(raw.number)} merged outside 2026 (${raw.merged_at})`);
  }
  if (errors.some((error) => error.startsWith(`${caseId}:`))) return null;
  return raw as unknown as PlannerLabelPr;
}

function parseLabel(raw: unknown, caseId: string, errors: string[]): PlannerLabel | null {
  if (!isRecord(raw)) {
    errors.push(`${caseId}: label must be an object`);
    return null;
  }
  if (raw.split !== "dev" && raw.split !== "test") errors.push(`${caseId}: label.split must be dev or test`);
  if (raw.kind !== "observed-one-pr" && raw.kind !== "split-proven") {
    errors.push(`${caseId}: label.kind must be observed-one-pr or split-proven`);
  }
  if (typeof raw.gold_split !== "boolean") errors.push(`${caseId}: label.gold_split must be a boolean`);
  if (raw.kind === "observed-one-pr" && raw.gold_split !== false) errors.push(`${caseId}: observed-one-pr needs gold_split false`);
  if (raw.kind === "split-proven" && raw.gold_split !== true) errors.push(`${caseId}: split-proven needs gold_split true`);
  if (typeof raw.parallel_gold !== "boolean") errors.push(`${caseId}: label.parallel_gold must be a boolean`);
  if (raw.parallel_gold === true && raw.kind !== "split-proven") errors.push(`${caseId}: only split-proven can be parallel gold`);
  if (typeof raw.disjoint_files !== "boolean") errors.push(`${caseId}: label.disjoint_files must be a boolean`);
  if (typeof raw.merged_separately !== "boolean") errors.push(`${caseId}: label.merged_separately must be a boolean`);
  if (!stringArray(raw.overlapping_files)) errors.push(`${caseId}: label.overlapping_files must be a string array`);
  if (!Number.isInteger(raw.issue_number) || (raw.issue_number as number) <= 0) errors.push(`${caseId}: label.issue_number must be a positive integer`);
  if (!COMMIT_RE.test(String(raw.base_commit))) errors.push(`${caseId}: label.base_commit must be a 40-char commit`);
  if (!nonEmptyString(raw.evidence_url)) errors.push(`${caseId}: label.evidence_url is required`);
  for (const field of ["label_source", "labeled_by", "labeled_at"] as const) {
    if (!nonEmptyString(raw[field])) errors.push(`${caseId}: label.${field} is required`);
  }
  if (!Array.isArray(raw.prs) || raw.prs.length === 0) {
    errors.push(`${caseId}: label.prs must be a non-empty array`);
    return null;
  }
  const prs = raw.prs.map((pr) => parseLabelPr(pr, caseId, errors));
  if (prs.some((pr) => pr === null)) return null;
  const parsedPrs = prs as PlannerLabelPr[];
  if (raw.kind === "observed-one-pr" && parsedPrs.length !== 1) errors.push(`${caseId}: observed-one-pr needs exactly one PR`);
  if (raw.kind === "split-proven" && parsedPrs.length < 2) errors.push(`${caseId}: split-proven needs two or more PRs`);
  if (new Set(parsedPrs.map((pr) => pr.number)).size !== parsedPrs.length) errors.push(`${caseId}: duplicate PR numbers in label`);
  if (errors.some((error) => error.startsWith(`${caseId}:`))) return null;
  return raw as unknown as PlannerLabel;
}

export interface BundleLoadResult {
  readonly ok: boolean;
  readonly errors: readonly string[];
  readonly bundle: PlannerBundle | null;
}

export function loadPlannerBundle(dir: string): BundleLoadResult {
  const root = resolve(dir);
  const errors: string[] = [];
  const check = verifyManifest(root);
  if (!check.ok) return { ok: false, errors: check.errors, bundle: null };
  const readJson = (name: string): unknown => {
    try {
      return JSON.parse(readFileSync(join(root, name), "utf8"));
    } catch (error) {
      errors.push(`${name} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  };
  const casesDoc = readJson("cases.json");
  const labelsDoc = readJson("labels.json");
  const metaDoc = readJson("meta.json");
  if (errors.length > 0) return { ok: false, errors, bundle: null };
  if (!isRecord(casesDoc) || casesDoc.schema !== "outer-planner-cases/v1") errors.push("cases.json schema must be outer-planner-cases/v1");
  if (!isRecord(labelsDoc) || labelsDoc.schema !== "outer-planner-labels/v1") errors.push("labels.json schema must be outer-planner-labels/v1");
  if (!isRecord(metaDoc) || metaDoc.schema !== "outer-planner-meta/v1") errors.push("meta.json schema must be outer-planner-meta/v1");
  if (errors.length > 0) return { ok: false, errors, bundle: null };

  const rawCases = (casesDoc as Record<string, unknown>).cases;
  const rawLabels = (labelsDoc as Record<string, unknown>).cases;
  if (!Array.isArray(rawCases) || rawCases.length === 0) errors.push("cases.json needs a non-empty cases array");
  if (!isRecord(rawLabels)) errors.push("labels.json needs a cases object");
  if (errors.length > 0) return { ok: false, errors, bundle: null };

  const cases: PlannerCase[] = [];
  const seen = new Set<string>();
  for (const rawCase of rawCases as unknown[]) {
    if (!isRecord(rawCase) || !nonEmptyString(rawCase.id)) {
      errors.push("every case needs an id");
      continue;
    }
    const caseId = rawCase.id;
    if (seen.has(caseId)) errors.push(`duplicate case id: ${caseId}`);
    seen.add(caseId);
    if (rawCase.split !== "dev" && rawCase.split !== "test") errors.push(`${caseId}: split must be dev or test`);
    if (!nonEmptyString(rawCase.repo) || !/^[\w.-]+\/[\w.-]+$/.test(rawCase.repo)) errors.push(`${caseId}: repo must be owner/name`);
    if (!COMMIT_RE.test(String(rawCase.base_commit))) errors.push(`${caseId}: base_commit must be a 40-char commit`);
    if (!nonEmptyString(rawCase.cutoff)) errors.push(`${caseId}: cutoff is required`);
    const issue = parseIssue(rawCase.issue, caseId, errors);
    if (issue !== null) {
      cases.push({
        id: caseId,
        split: rawCase.split as "dev" | "test",
        repo: rawCase.repo as string,
        base_commit: rawCase.base_commit as string,
        cutoff: rawCase.cutoff as string,
        issue,
      });
    }
  }

  const labels: Record<string, PlannerLabel> = {};
  for (const [caseId, rawLabel] of Object.entries(rawLabels as Record<string, unknown>)) {
    const label = parseLabel(rawLabel, caseId, errors);
    if (label !== null) labels[caseId] = label;
  }

  for (const entry of cases) {
    const label = labels[entry.id];
    if (label === undefined) {
      errors.push(`${entry.id}: missing label`);
      continue;
    }
    if (label.split !== entry.split) errors.push(`${entry.id}: label split ${label.split} differs from case split ${entry.split}`);
    if (label.issue_number !== entry.issue.number) errors.push(`${entry.id}: label issue_number differs from case issue.number`);
    if (label.base_commit !== entry.base_commit) errors.push(`${entry.id}: label base_commit differs from case base_commit`);
    for (const leak of findLeaks(entry.issue, label)) errors.push(`${entry.id}: ${leak}`);
  }
  for (const caseId of Object.keys(labels)) {
    if (!seen.has(caseId)) errors.push(`${caseId}: label has no case`);
  }

  const meta = metaDoc as PlannerMeta;
  if (!isRecord(meta.dev_test_split) || !stringArray(meta.dev_test_split.test) || !stringArray(meta.dev_test_split.dev)) {
    errors.push("meta.json needs dev_test_split.test and dev_test_split.dev");
  } else {
    for (const entry of cases) {
      const expected = entry.split === "test" ? meta.dev_test_split.test : meta.dev_test_split.dev;
      if (!expected.includes(entry.id)) errors.push(`${entry.id}: missing from meta.json dev_test_split.${entry.split}`);
    }
  }
  if (!isRecord(meta.leakage_control)) errors.push("meta.json needs leakage_control");

  if (errors.length > 0) return { ok: false, errors, bundle: null };
  return {
    ok: true,
    errors: [],
    bundle: { dir: root, manifest: check.files.map((file) => ({ file: file.file, sha256: file.expected })), cases, labels, meta },
  };
}

export function loadPlannerBundleOrThrow(dir: string): PlannerBundle {
  const result = loadPlannerBundle(dir);
  if (!result.ok || result.bundle === null) {
    throw new Error(`planner bundle check failed:\n- ${result.errors.join("\n- ")}`);
  }
  return result.bundle;
}

function parseArgs(argv: readonly string[]): { command: string; dir: string } {
  let command = "verify";
  let dir = "eval/outer/planner";
  const rest = [...argv];
  if (rest[0] !== undefined && !rest[0].startsWith("--")) command = rest.shift()!;
  for (let index = 0; index < rest.length; index += 1) {
    if (rest[index] === "--dir") {
      dir = rest[index + 1] ?? dir;
      index += 1;
    }
  }
  return { command, dir };
}

if (import.meta.main) {
  const { command, dir } = parseArgs(process.argv.slice(2));
  if (command !== "verify") {
    console.error(`unknown command: ${command}`);
    process.exit(2);
  }
  const result = loadPlannerBundle(dir);
  const summary = result.ok && result.bundle
    ? {
        ok: true,
        dir: result.bundle.dir,
        files: result.bundle.manifest,
        cases: result.bundle.cases.length,
        split: {
          test: result.bundle.cases.filter((entry) => entry.split === "test").length,
          dev: result.bundle.cases.filter((entry) => entry.split === "dev").length,
        },
        kinds: {
          observed_one_pr: Object.values(result.bundle.labels).filter((label) => label.kind === "observed-one-pr").length,
          split_proven: Object.values(result.bundle.labels).filter((label) => label.kind === "split-proven").length,
          parallel_gold: Object.values(result.bundle.labels).filter((label) => label.parallel_gold).length,
        },
      }
    : { ok: false, errors: result.errors };
  console.log(JSON.stringify(summary, null, 2));
  process.exit(result.ok ? 0 : 1);
}
