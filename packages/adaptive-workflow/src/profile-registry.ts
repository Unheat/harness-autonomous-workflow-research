/**
 * Worker profile registry. A profile is a markdown file with YAML frontmatter
 * (`name`, `kinds`, `workflow`, `gates`, `helpers`). Profiles are frozen and
 * pinned by the hash of the whole file; one task kind maps to one profile.
 */

import { readFileSync, readdirSync } from "node:fs";
import { basename, extname, join, relative, sep } from "node:path";
import { parse as parseYaml } from "yaml";
import { TASK_KINDS, deepFreeze, type TaskKind } from "./contracts.js";
import {
  isRecord,
  requireArrayOfStrings,
  requireEnum,
  requireNonEmptyString,
  requireRecord,
  ValidationError,
} from "./errors.js";
import { sha256Hex } from "./hash.js";
import type { ProfileRef } from "./report.js";

export const ORCHESTRATE_PROFILES_DIR = ".agents/skills/orchestrate/profiles";
export const PROFILE_GATES = ["plan", "pr"] as const;

export interface WorkerProfile {
  readonly name: string;
  readonly file: string;
  readonly hash: string;
  readonly kinds: readonly TaskKind[];
  readonly workflow: string;
  readonly gates: readonly string[];
  readonly helpers: readonly string[];
}

export interface ProfileLoadOptions {
  /** Root used to display `file` as a repo-relative path. */
  readonly relativeTo?: string;
}

function displayPath(filePath: string, relativeTo?: string): string {
  const shown = relativeTo === undefined ? filePath : relative(relativeTo, filePath);
  return shown.split(sep).join("/").replace(/^(\.\/)+/, "");
}

function splitFrontmatter(text: string, source: string): Record<string, unknown> {
  const lines = text.split(/\r?\n/);
  if (lines[0] !== "---") {
    throw new ValidationError("INVALID_TYPE", `${source}: missing YAML frontmatter`);
  }
  const end = lines.indexOf("---", 1);
  if (end === -1) {
    throw new ValidationError("INVALID_TYPE", `${source}: unterminated YAML frontmatter`);
  }
  let parsed: unknown;
  try {
    parsed = parseYaml(lines.slice(1, end).join("\n"));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new ValidationError("INVALID_TYPE", `${source}: invalid YAML frontmatter: ${message}`);
  }
  if (!isRecord(parsed)) {
    throw new ValidationError("INVALID_TYPE", `${source}: frontmatter must be a mapping`);
  }
  return parsed;
}

function normalizeProfile(input: unknown): WorkerProfile {
  const raw = requireRecord(input, "profile");
  const name = requireNonEmptyString(raw.name, "profile.name");
  const file = requireNonEmptyString(raw.file, "profile.file");
  const hash = requireNonEmptyString(raw.hash, "profile.hash");
  const kinds = requireArrayOfStrings(raw.kinds, "profile.kinds", { minItems: 1 }).map((kind, index) =>
    requireEnum(kind, `profile.kinds[${index}]`, TASK_KINDS),
  );
  if (new Set(kinds).size !== kinds.length) {
    throw new ValidationError("INVALID_STATE", `profile ${name}: duplicate kind in kinds`);
  }
  const workflow = requireNonEmptyString(raw.workflow, "profile.workflow");
  const gates = requireArrayOfStrings(raw.gates, "profile.gates").map((gate, index) =>
    requireEnum(gate, `profile.gates[${index}]`, PROFILE_GATES),
  );
  if (new Set(gates).size !== gates.length) {
    throw new ValidationError("INVALID_STATE", `profile ${name}: duplicate gate in gates`);
  }
  const helpers = requireArrayOfStrings(raw.helpers, "profile.helpers");
  if (new Set(helpers).size !== helpers.length) {
    throw new ValidationError("INVALID_STATE", `profile ${name}: duplicate helper in helpers`);
  }
  return deepFreeze({ name, file, hash, kinds, workflow, gates, helpers });
}

/** Parse a profile from markdown text. The name must match the file stem when given. */
export function parseProfile(text: string, options: { file?: string; stem?: string } = {}): WorkerProfile {
  const source = options.file ?? options.stem ?? "profile";
  const meta = splitFrontmatter(text, source);
  const name = requireNonEmptyString(meta.name, "name");
  if (options.stem !== undefined && name !== options.stem) {
    throw new ValidationError(
      "INVALID_STATE",
      `${source}: frontmatter name "${name}" must match file stem "${options.stem}"`,
    );
  }
  return normalizeProfile({
    name,
    file: options.file ?? `${name}.md`,
    hash: sha256Hex(text),
    kinds: meta.kinds,
    workflow: meta.workflow,
    gates: meta.gates,
    helpers: meta.helpers,
  });
}

export function loadProfileFile(filePath: string, options: ProfileLoadOptions = {}): WorkerProfile {
  let text: string;
  try {
    text = readFileSync(filePath, "utf8");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new ValidationError("INVALID_STATE", `cannot read profile ${filePath}: ${message}`);
  }
  const stem = basename(filePath, extname(filePath));
  return parseProfile(text, { file: displayPath(filePath, options.relativeTo), stem });
}

export class ProfileRegistry {
  readonly #byName = new Map<string, WorkerProfile>();
  readonly #byKind = new Map<TaskKind, WorkerProfile>();

  constructor(profiles: readonly WorkerProfile[] = []) {
    for (const profile of profiles) this.register(profile);
  }

  register(input: unknown): WorkerProfile {
    const profile = normalizeProfile(input);
    if (this.#byName.has(profile.name)) {
      throw new ValidationError("INVALID_STATE", `duplicate profile name: ${profile.name}`);
    }
    for (const kind of profile.kinds) {
      const existing = this.#byKind.get(kind);
      if (existing !== undefined) {
        throw new ValidationError(
          "INVALID_STATE",
          `task kind "${kind}" is served by two profiles: ${existing.name} and ${profile.name}`,
        );
      }
    }
    this.#byName.set(profile.name, profile);
    for (const kind of profile.kinds) this.#byKind.set(kind, profile);
    return profile;
  }

  has(name: string): boolean {
    return this.#byName.has(name);
  }

  get(name: string): WorkerProfile {
    const key = requireNonEmptyString(name, "name");
    const profile = this.#byName.get(key);
    if (!profile) throw new ValidationError("INVALID_STATE", `unknown profile: ${key}`);
    return profile;
  }

  findKind(kind: TaskKind): WorkerProfile | undefined {
    return this.#byKind.get(requireEnum(kind, "kind", TASK_KINDS));
  }

  resolveKind(kind: TaskKind): WorkerProfile {
    const profile = this.findKind(kind);
    if (!profile) throw new ValidationError("INVALID_STATE", `no profile serves task kind: ${kind}`);
    return profile;
  }

  pinned(name: string): ProfileRef {
    const profile = this.get(name);
    return Object.freeze({ name: profile.name, file: profile.file, hash: profile.hash });
  }

  list(): readonly WorkerProfile[] {
    return Object.freeze([...this.#byName.values()].sort((a, b) => a.name.localeCompare(b.name)));
  }
}

export function loadProfileDirectory(dirPath: string, options: ProfileLoadOptions = {}): ProfileRegistry {
  let files: string[];
  try {
    files = readdirSync(dirPath, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
      .map((entry) => entry.name)
      .sort();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new ValidationError("INVALID_STATE", `cannot read profile directory ${dirPath}: ${message}`);
  }
  return new ProfileRegistry(files.map((file) => loadProfileFile(join(dirPath, file), options)));
}
