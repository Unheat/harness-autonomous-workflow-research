import os from 'node:os';
import path from 'node:path';

/** Resource names must identify one child, never its containing directory. */
export function isValidSkillName(name: string): boolean {
  return typeof name === 'string' && !!name.trim() && name === name.trim()
    && name !== '.' && !name.includes('..') && !/[\\/\0]/.test(name);
}

/**
 * The strictest skill-name grammar among the target harnesses.
 *
 * `@deepseek-ai/dsh-skill` defines `SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/`, and its
 * filesystem provider logs `invalid skill name` and drops the skill. A declaration outside
 * this grammar is therefore not portable, even when every other harness would load it.
 */
export const DSH_SKILL_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Whether DSH (and this manager's shared grammar) will accept the name. */
export function isDshSkillName(name: string): boolean {
  return DSH_SKILL_NAME_PATTERN.test(name);
}

/**
 * Rewrites human-typed input into the cross-harness kebab-case grammar.
 * Returns an empty string when nothing usable remains.
 */
export function sanitizeSkillName(rawName: string): string {
  const collapsed = (rawName || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '');
  return collapsed.slice(0, 64).replace(/-+$/g, '');
}

/** Native user roots; OpenCode follows XDG_CONFIG_HOME. */
export function globalSkillRoots(): string[] {
  const home = os.homedir();
  return [
    ...['.zcode', '.claude', '.cursor', '.codex', '.dsh', '.agents'].map(dir => path.join(home, dir, 'skills')),
    path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'opencode', 'skills')
  ];
}
