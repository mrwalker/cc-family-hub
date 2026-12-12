/**
 * The assistant's scheduled jobs (docs/assistant.md#its-jobs). Each does its steps in code
 * and wakes the agent only to write.
 *
 *   family-hub assistant daily     [--post C | --no-post] [--verbose]   the week's plan, and a summary
 *   family-hub assistant movies    [--post C | --no-post] [--verbose]   the month's movie picks
 *   family-hub assistant briefing  --channel C [--force] [--dry-run] [--to C]   a trip's briefing, when due
 *   family-hub assistant inbox     [--to C]                              answers questions asked on the hub
 *   family-hub assistant doctor    [--max-age-hours N]                   checks the live hub
 *
 * Each prints nothing a scheduler would post when all is well, and says what went wrong
 * when it isn't (exit 1). The agent and chat come from family.yaml → hub.agent.
 */

import { loadAssistantConfig } from "./config.js";
import { runnerFor } from "./runner.js";
import { briefing } from "./briefing.js";
import { inbox } from "./inbox.js";
import { daily, movies } from "./daily.js";
import { familyHub } from "./util.js";

const USAGE = "Usage: family-hub assistant daily | movies | briefing --channel C | inbox | doctor   (docs/assistant.md)";

async function main(): Promise<number> {
  const [job, ...argv] = process.argv.slice(2);
  const jobs: Record<string, typeof daily> = {
    daily, movies, briefing, inbox,
    async doctor(argv, _config, runner) {
      const r = familyHub(["doctor", ...argv]);
      if (r.out.includes("DOCTOR OK")) { console.log(runner.quiet); return 0; }
      console.log(`:warning: The hub check failed.\n\`\`\`\n${r.out.trim().slice(-1500)}\n\`\`\``);
      return 1;
    },
  };
  if (!job || !jobs[job]) { console.log(USAGE); return 2; }
  const config = loadAssistantConfig();
  return jobs[job](argv, config, runnerFor(config));
}

main().then(code => process.exit(code), err => {
  console.log(`:warning: family-hub assistant ${process.argv[2] ?? ""} failed: ${(err as Error).message}`);
  process.exit(1);
});
