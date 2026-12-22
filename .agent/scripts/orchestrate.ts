#!/usr/bin/env bun
/**
 * Outer-loop CLI: run one validated plan through a harness binding.
 * Usage: orchestrate --harness <id> --plan <file> [--dry-run]
 */

import { resolve } from "node:path";
import {
  createFakeAdapter,
  createTmuxSessionAdapter,
  loadHarnessBinding,
  loadOrchestratePlan,
  runOrchestration,
} from "../../packages/adaptive-workflow/src/index.js";

interface CliArgs {
  harness?: string;
  plan?: string;
  dryRun: boolean;
  help: boolean;
}

const USAGE = "Usage: orchestrate --harness <id> --plan <file> [--dry-run]";

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = { dryRun: false, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]!;
    if (token === "--dry-run") {
      args.dryRun = true;
    } else if (token === "--help" || token === "-h") {
      args.help = true;
    } else if (token === "--harness" || token === "--plan") {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("--")) throw new Error(`${token} needs a value`);
      index += 1;
      if (token === "--harness") args.harness = value;
      else args.plan = value;
    } else {
      throw new Error(`unknown argument: ${token}`);
    }
  }
  return args;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(USAGE);
    return;
  }
  if (args.harness === undefined || args.plan === undefined) {
    console.error(USAGE);
    process.exit(2);
  }
  const root = process.cwd();
  const binding = loadHarnessBinding(args.harness, { root });
  const plan = loadOrchestratePlan(resolve(root, args.plan));
  const adapter = args.dryRun
    ? createFakeAdapter()
    : createTmuxSessionAdapter({ binding, root });
  const result = await runOrchestration({ root, binding, plan, adapter });
  console.log(
    JSON.stringify(
      {
        runId: result.runId,
        runDir: result.runDir,
        events: result.events.length,
        evidence: result.evidence.map((record) => record.id),
        report: result.report,
      },
      null,
      2,
    ),
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
