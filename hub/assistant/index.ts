/**
 * The assistant's scheduled jobs (docs/assistant.md#its-jobs). Each does its steps in code
 * and wakes the agent only to write.
 *
 *   family-hub assistant daily     [--post C | --no-post] [--verbose]   the week's plan, and a summary
 *   family-hub assistant movies    [--post C | --no-post] [--verbose]   the month's movie picks
 *   family-hub assistant briefing  --channel C [--force] [--dry-run] [--to C]   a trip's briefing, when due
 *   family-hub assistant inbox     [--to C]                              answers questions asked on the hub
 *   family-hub assistant doctor    [--max-age-hours N]                   checks the live hub
 *   family-hub assistant install   [--dry-run]                           sets up the host (install.ts)
 *   family-hub assistant instructions [--agent A | --channel C]          what an agent is told about the hub
 *
 * Any job takes --pull: git pull and npm install in this hub repo first, then the job runs
 * with what was pulled. The daily job is scheduled with it, so the host keeps up.
 *
 * Each prints nothing a scheduler would post when all is well, and says what went wrong
 * when it isn't (exit 1). The agent and chat come from family.yaml → hub.agent.
 */

import { loadAssistantConfig } from "./config.js";
import { runnerFor } from "./runner.js";
import { briefing } from "./briefing.js";
import { inbox } from "./inbox.js";
import { daily, movies } from "./daily.js";
import { install, instructions } from "./install.js";
import { BIN, familyHub } from "./util.js";
import { spawnSync } from "child_process";
import { existsSync } from "fs";

const USAGE = "Usage: family-hub assistant daily | movies | briefing --channel C | inbox | doctor | install | instructions   (docs/assistant.md)";

/**
 * git pull and npm install in this hub repo, then the job in a new process, so it runs the
 * Homestream version just installed. Quiet when all goes well, like the jobs.
 */
function pullThenRun(job: string, argv: string[]): number {
  const env = { ...process.env, PATH: ["/opt/homebrew/bin", "/usr/local/bin", process.env.PATH].filter(Boolean).join(":") };
  const steps: [string, string[]][] = [["git", ["pull", "--ff-only", "-q"]], ["npm", ["install", "--silent", "--no-audit", "--no-fund"]]];
  for (const [cmd, args] of steps) {
    const r = spawnSync(cmd, args, { encoding: "utf8", env, timeout: 300_000 });
    if (r.status !== 0) {
      const said = `${r.stdout ?? ""}${r.stderr ?? ""}${r.error?.message ?? ""}`.trim().slice(-800);
      console.log(`:warning: ${cmd} ${args[0]} failed before the ${job} job, so it didn't run.\n${"```"}\n${said}\n${"```"}`);
      return 1;
    }
  }
  const local = "node_modules/.bin/family-hub";
  return spawnSync(process.execPath, [existsSync(local) ? local : BIN, "assistant", job, ...argv], { stdio: "inherit", env }).status ?? 1;
}

async function main(): Promise<number> {
  const [job, ...argv] = process.argv.slice(2);
  const jobs: Record<string, typeof daily> = {
    daily, movies, briefing, inbox, install, instructions,
    async doctor(argv, _config, runner) {
      const r = familyHub(["doctor", ...argv]);
      if (r.out.includes("DOCTOR OK")) { console.log(runner.quiet); return 0; }
      console.log(`:warning: The hub check failed.\n\`\`\`\n${r.out.trim().slice(-1500)}\n\`\`\``);
      return 1;
    },
  };
  if (!job || !jobs[job]) { console.log(USAGE); return 2; }
  if (argv.includes("--pull")) return pullThenRun(job, argv.filter(a => a !== "--pull"));
  const config = loadAssistantConfig();
  return jobs[job](argv, config, runnerFor(config));
}

main().then(code => process.exit(code), err => {
  console.log(`:warning: family-hub assistant ${process.argv[2] ?? ""} failed: ${(err as Error).message}`);
  process.exit(1);
});
