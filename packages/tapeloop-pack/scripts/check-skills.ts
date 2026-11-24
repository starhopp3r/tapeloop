// `npm run check:skills`: runs the skills check (skills-check.ts) and exits 1 on any problem.
import { checkSkills } from "./skills-check.ts";

const { skills, problems } = checkSkills();
if (problems.length > 0) {
  for (const p of problems) process.stderr.write(`${p}\n`);
  process.stderr.write(`\n${problems.length} problem(s) in TapeLoop's skills.\n`);
  process.exit(1);
}
process.stdout.write(`${skills.length} skills checked: no problems.\n`);
