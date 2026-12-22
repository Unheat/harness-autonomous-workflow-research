/**
 * One dispatch message per lane: worker prompt path, helpers mode, report
 * path, pinned profile reference and brief. The adapter delivers it through
 * `worker.brief`; the worker learns its role from this message.
 */

import { createBrief, type Brief } from "./report.js";

export function composeDispatchMessage(input: {
  workerPromptPath: string;
  brief: Brief;
  helpersMode: string;
  reportPath: string;
}): string {
  const brief = createBrief(input.brief);
  return [
    "You are a lane worker.",
    "",
    `Read and follow this worker prompt first: ${input.workerPromptPath}`,
    `Helpers mode: ${input.helpersMode}`,
    `Write your worker report JSON to: ${input.reportPath}`,
    `Pinned profile: ${brief.profile.name} (${brief.profile.file}) sha256=${brief.profile.hash}`,
    "",
    "Brief:",
    JSON.stringify(brief, null, 2),
    "",
  ].join("\n");
}
