/** Tmux process boundary: executable args include `-L <socket>` for isolation. */

import { spawnSync } from "node:child_process";
import { ValidationError } from "./errors.js";

export type TmuxExec = (args: readonly string[]) => string;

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
