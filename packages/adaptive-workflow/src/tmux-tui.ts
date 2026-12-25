/** Constants and pane parsing for the Freebuff-style TUI driven over tmux. */

export const TMUX_SOCKET = "fb-orch";
export const TMUX_READY_PROMPT = "Enter a coding task or / for commands";
export const TMUX_SESSION_RELEASED_TEXT = "This session was released";
export const TMUX_MODEL_HINT = "choose model";
export const TMUX_REASONING_HINT = "Enter save";
export const TMUX_COLS = "140";
export const TMUX_ROWS = "45";
export const DEFAULT_POLL_INTERVAL_MS = 250;
export const DEFAULT_READY_TIMEOUT_MS = 60_000;
export const DEFAULT_WORKER_PROMPT = ".agents/skills/orchestrate/worker.md";
export const MAX_PICKER_STEPS = 30;

const SELECTED_MARKER = "›";

export function selectedLine(pane: string): string | undefined {
  const line = pane.split(/\r?\n/).find((candidate) => candidate.includes(SELECTED_MARKER));
  if (line === undefined) return undefined;
  return line
    .slice(line.indexOf(SELECTED_MARKER) + SELECTED_MARKER.length)
    .replace(/[│|]\s*$/, "")
    .trim();
}

export function matchesModel(content: string | undefined, model: string): boolean {
  return content !== undefined && content.includes(model);
}

export function matchesEffort(content: string | undefined, effort: string): boolean {
  if (content === undefined) return false;
  const value = content.trim().toLowerCase();
  const target = effort.trim().toLowerCase();
  return value === target || value.startsWith(`${target} `) || value.startsWith(`${target}(`);
}

export function isReadyPane(pane: string): boolean {
  return pane.includes(TMUX_READY_PROMPT);
}

export function isSessionReleased(pane: string): boolean {
  return pane.includes(TMUX_SESSION_RELEASED_TEXT);
}

export function isModelMenu(pane: string): boolean {
  return pane.includes(TMUX_MODEL_HINT);
}

export function isReasoningMenu(pane: string): boolean {
  return pane.includes("Reasoning") && pane.includes(TMUX_REASONING_HINT);
}

export function statusMatches(pane: string, expectedStatus: string): boolean {
  return isReadyPane(pane) && pane.includes(expectedStatus);
}
