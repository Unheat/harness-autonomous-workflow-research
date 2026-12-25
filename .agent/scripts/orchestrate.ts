#!/usr/bin/env bun
/**
 * Outer-loop helper CLI.
 *   orchestrate install --target <dir> [--dry-run]
 *   orchestrate validate --plan <file>
 *   orchestrate run --harness <id> --plan <file> [--dry-run]
 *   orchestrate --harness <id> --plan <file> [--dry-run]   (legacy form)
 */

import { relative, resolve, sep } from "node:path";
import {
  assertApprovedGoalContract,
  assertTaskLeasesAllowed,
  createFakeAdapter,
  createTmuxSessionAdapter,
  installWorkflow,
  loadHarnessBinding,
  loadOrchestratePlan,
  loadProfileDirectory,
  ORCHESTRATE_PROFILES_DIR,
  prepareGitWorktree,
  resolveHarnessBindingFile,
  runOrchestration,
  SETUP_GUIDE_REL,
  ValidationError,
  validateTaskGraph,
} from "../../packages/adaptive-workflow/src/index.js";

interface CliArgs {
  command: "run" | "validate" | "install";
  harness?: string;
  plan?: string;
  target?: string;
  dryRun: boolean;
  help: boolean;
}

const USAGE = [
  "Usage:",
  "  orchestrate install --target <dir> [--dry-run]",
  "  orchestrate validate --plan <file>",
  "  orchestrate run --harness <id> --plan <file> [--dry-run]",
  "  orchestrate --harness <id> --plan <file> [--dry-run]",
].join("\n");

function parseArgs(argv: string[]): CliArgs {
  let command: CliArgs["command"] = "run";
  let rest = argv;
  if (argv[0] === "run" || argv[0] === "validate" || argv[0] === "install") {
    command = argv[0];
    rest = argv.slice(1);
  }
  const args: CliArgs = { command, dryRun: false, help: false };
  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index]!;
    if (token === "--dry-run") {
      args.dryRun = true;
    } else if (token === "--help" || token === "-h") {
      args.help = true;
    } else if (token === "--harness" || token === "--plan" || token === "--target") {
      const value = rest[index + 1];
      if (value === undefined || value.startsWith("--")) throw new Error(`${token} needs a value`);
      index += 1;
      if (token === "--harness") args.harness = value;
      else if (token === "--plan") args.plan = value;
      else args.target = value;
    } else {
      throw new Error(`unknown argument: ${token}`);
    }
  }
  return args;
}

function allowFlags(args: CliArgs, allowed: readonly string[]): void {
  if (args.dryRun && !allowed.includes("--dry-run")) throw new Error(`${args.command} does not take --dry-run`);
  if (args.harness !== undefined && !allowed.includes("--harness")) throw new Error(`${args.command} does not take --harness`);
  if (args.plan !== undefined && !allowed.includes("--plan")) throw new Error(`${args.command} does not take --plan`);
  if (args.target !== undefined && !allowed.includes("--target")) throw new Error(`${args.command} does not take --target`);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(USAGE);
    return;
  }
  const root = process.cwd();

  if (args.command === "install") {
    allowFlags(args, ["--target", "--dry-run"]);
    const target = resolve(root, args.target ?? ".");
    const sourceRoot = resolve(import.meta.dir, "../..");
    const result = installWorkflow({ sourceRoot, target, dryRun: args.dryRun });
    console.log(JSON.stringify(result, null, 2));
    console.error(
      `First-time setup: ask the agent to read ${SETUP_GUIDE_REL} and set up your harness (capy, freebuff) for this project.`,
    );
    return;
  }

  allowFlags(args, args.command === "validate" ? ["--plan"] : ["--harness", "--plan", "--dry-run"]);
  if (args.plan === undefined) {
    console.error(USAGE);
    process.exit(2);
  }
  const planPath = resolve(root, args.plan);

  if (args.command === "validate") {
    const plan = loadOrchestratePlan(planPath);
    const contract = assertApprovedGoalContract(plan.goalContract);
    const profiles = loadProfileDirectory(`${root}/${ORCHESTRATE_PROFILES_DIR}`, { relativeTo: root });
    const validated = validateTaskGraph(plan.taskGraph, { profiles });
    if (validated.graph.goalContractHash !== contract.contentHash) {
      throw new ValidationError(
        "POLICY_DENIED",
        "task graph goalContractHash does not match the approved goal contract",
      );
    }
    assertTaskLeasesAllowed(contract, validated.graph.tasks);
    console.log(
      JSON.stringify(
        {
          ok: true,
          goalContractHash: contract.contentHash,
          revision: validated.graph.revision,
          tasks: validated.graph.tasks.length,
          waves: validated.waves,
          concurrencyBudget: validated.graph.concurrencyBudget,
        },
        null,
        2,
      ),
    );
    return;
  }

  if (args.harness === undefined) {
    console.error(USAGE);
    process.exit(2);
  }
  const binding = loadHarnessBinding(args.harness, { root });
  const bindingFile = relative(root, resolveHarnessBindingFile(args.harness, { root })).split(sep).join("/");
  const plan = loadOrchestratePlan(planPath);
  if (!args.dryRun && binding.transport !== "session") {
    throw new ValidationError(
      "INVALID_STATE",
      `binding "${binding.id}" uses transport "${binding.transport}"; this local runner supports only "session" workers. Run the loop natively from the harness chief (see ${SETUP_GUIDE_REL}).`,
    );
  }
  const adapter = args.dryRun
    ? createFakeAdapter({ transport: binding.transport })
    : createTmuxSessionAdapter({ binding, root });
  const result = await runOrchestration({
    root,
    binding,
    plan,
    adapter,
    bindingFile,
    prepareWorkspace: args.dryRun ? undefined : prepareGitWorktree,
    ...(args.dryRun ? { enforceHelperGates: false } : {}),
  });
  console.log(
    JSON.stringify(
      {
        runId: result.runId,
        runDir: result.runDir,
        events: result.events.length,
        evidence: result.evidence.map((record) => record.id),
        lanes: result.lanes,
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
