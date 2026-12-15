import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

import { ANTIGRAVITY_CONFIG_DIR, ANTIGRAVITY_GLOBAL_SKILLS_MANIFEST, GLOBAL_SKILLS_DIR, HOME_DIR } from '../config';
import { isAntigravityInstalled } from './antigravity-user-mcp';

/**
 * Antigravity global skills manifest projection.
 *
 * Antigravity discovers user-scope skills through `~/.gemini/config/skills.json`, whose `entries`
 * list extra skill roots scanned one level deep. On machines where that manifest does not list
 * `~/.agents/skills` — the manager's global skill store — a skill the manager reports as globally
 * ON loads in every harness except Antigravity. This projection ensures that one entry exists and
 * preserves every other entry and field in the manifest.
 */

/** Entry the manager guarantees: Antigravity scans `~/.agents/skills/<name>/SKILL.md`. */
export const ANTIGRAVITY_GLOBAL_SKILLS_ENTRY = '~/.agents/skills';

export type AntigravitySkillsManifestState = 'current' | 'missing' | 'stale' | 'blocked';

export interface AntigravitySkillsManifestReport {
  state: AntigravitySkillsManifestState;
  path: string;
  /** True only when a sync actually rewrote the manifest. */
  changed: boolean;
  reason?: string;
}

function isSymlink(target: string): boolean {
  try {
    return fs.lstatSync(target).isSymbolicLink();
  } catch {
    return false;
  }
}

function readManifest(): { ok: boolean; value: Record<string, any> | null } {
  if (!fs.existsSync(ANTIGRAVITY_GLOBAL_SKILLS_MANIFEST)) return { ok: true, value: null };
  try {
    const parsed = JSON.parse(fs.readFileSync(ANTIGRAVITY_GLOBAL_SKILLS_MANIFEST, 'utf-8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ok: false, value: null };
    return { ok: true, value: parsed };
  } catch {
    return { ok: false, value: null };
  }
}

/** Expands a manifest path the way Antigravity does (`~/` is home-relative, else absolute). */
function resolveEntryPath(raw: string): string {
  if (raw === '~' || raw.startsWith('~/')) return path.join(HOME_DIR, raw.slice(1));
  return path.resolve(raw);
}

/** True when the manifest already lists the manager's global skills directory. */
function hasGlobalSkillsEntry(manifest: Record<string, any> | null): boolean {
  const entries = Array.isArray(manifest?.entries) ? manifest!.entries : [];
  const wanted = path.resolve(GLOBAL_SKILLS_DIR);
  return entries.some(entry => typeof entry?.path === 'string' && resolveEntryPath(entry.path) === wanted);
}

/**
 * Computes the manifest state without writing anything.
 *
 * @returns State, path and why a blocked file was refused.
 */
export function inspectAntigravityGlobalSkills(): AntigravitySkillsManifestReport {
  const base = { path: ANTIGRAVITY_GLOBAL_SKILLS_MANIFEST, changed: false };
  if (!isAntigravityInstalled()) return { ...base, state: 'current' };
  if (isSymlink(ANTIGRAVITY_GLOBAL_SKILLS_MANIFEST)) {
    return { ...base, state: 'blocked', reason: 'a symlink into another config' };
  }
  const manifest = readManifest();
  if (!manifest.ok) return { ...base, state: 'blocked', reason: 'not a valid JSON object' };
  if (manifest.value === null) return { ...base, state: 'missing' };
  return { ...base, state: hasGlobalSkillsEntry(manifest.value) ? 'current' : 'stale' };
}

/**
 * Ensures `~/.gemini/config/skills.json` lists `~/.agents/skills`, keeping everything else.
 *
 * @returns State after the sync; `changed` is false when the entry already existed.
 */
export async function syncAntigravityGlobalSkills(): Promise<AntigravitySkillsManifestReport> {
  const inspected = inspectAntigravityGlobalSkills();
  if (inspected.state === 'blocked' || inspected.state === 'current') return inspected;

  const manifest = readManifest();
  const value = manifest.ok && manifest.value ? manifest.value : {};
  if (!hasGlobalSkillsEntry(value)) {
    const entries = Array.isArray(value.entries) ? [...value.entries] : [];
    entries.push({ path: ANTIGRAVITY_GLOBAL_SKILLS_ENTRY });
    value.entries = entries;
  }

  await fsp.mkdir(ANTIGRAVITY_CONFIG_DIR, { recursive: true });
  const tmpPath = `${ANTIGRAVITY_GLOBAL_SKILLS_MANIFEST}.tmp`;
  await fsp.writeFile(tmpPath, JSON.stringify(value, null, 2) + '\n', 'utf-8');
  await fsp.rename(tmpPath, ANTIGRAVITY_GLOBAL_SKILLS_MANIFEST);

  return { ...inspected, state: 'current', changed: true };
}
