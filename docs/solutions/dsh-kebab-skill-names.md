# Solution: DSH silently drops non-kebab skill names

**Problem**: a fully project-local skill (`next-N-jobs` in `career-ops`) was active in the manager
(`LOCAL ACTIVE`) and visible to Claude Code, Cursor and Freebuff, but never appeared in DeepSeek
Harness (DSH). Globally active, catalog-backed skills appeared normally.

**Verified facts** (read from the installed DSH bundle, not inferred):

1. Discovery is not the problem. `@deepseek-ai/dsh-skill-filesystem` resolves four roots:
   `{projectRoot}/.dsh/skills` (`project-dsh`, rank 100), `{projectRoot}/.agents/skills`
   (`project-agents`, rank 200), `$DSH_HOME/skills` (`user-dsh`, rank 400) and
   `$DSH_HOME/agents/skills` (`user-agents`, rank 500). Both scopes are scanned, so the
   `.dsh/skills -> ../.agents/skills` adapter is sufficient.
2. `findProjectRoot` ascends to `.git`, which `career-ops` has at its root.
3. The name grammar is the blocker. `@deepseek-ai/dsh-skill/lib/index.js` defines
   `SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/` and `isSkillName` tests it. The filesystem
   provider calls `isSkillName(name)` while parsing frontmatter and, on failure, logs
   `skill file <path> ignored: invalid skill name "<name>"` and returns without registering
   the skill. `next-N-jobs` has an uppercase `N`, so DSH drops it while every other harness
   loads it — a silent, per-harness divergence.
4. This is not the Freebuff `/` versus `/skill:` question: DSH's `/skills` surface is fed by
   the same registry, so an unregistered skill cannot appear there.

**Fix**:

- `.agent/src/skill-paths.ts` — `DSH_SKILL_NAME_PATTERN`, `isDshSkillName`, and
  `sanitizeSkillName` publish the strictest harness grammar once.
- `.agent/src/skills.ts` — `createLocalSkill` sanitizes human input into kebab-case, so a new
  skill cannot be installed under a name DSH will reject; the result message says what it
  normalized.
- `.agent/src/services/skill-loadability.ts` — uses the same grammar and says DSH silently
  ignores any other name, instead of a generic "lowercase a-z" warning.
- `.agent/ui/routes.ts` + `index.html` — `/api/status` attaches `loadability` to every skill
  and the Skills Manager row shows `⚠ Portability` with the reason on hover. A green toggle
  is a claim about the manager; this badge keeps it from reading as "every harness loads it".
- Renaming an existing skill is the user's call (a folder rename plus `name:` in
  `SKILL.md`); the manager never rewrites a project's own declaration silently.

**Test**: `tests/skill-name-portability.test.ts` pins the grammar, sanitization and the
warning; `tests/skill-loadability.test.ts` still covers the other frontmatter blockers.
