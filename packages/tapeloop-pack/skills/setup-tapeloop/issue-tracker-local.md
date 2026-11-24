**Local Markdown** in `.scratch/`, committed with the project.

- One feature per directory: `.scratch/<feature-slug>/`.
- Tickets are one file each: `.scratch/<feature-slug>/issues/<NN>-<slug>.md`, numbered from `01` in dependency order, never one combined file.
- Each ticket has a `Status:` line near the top (`open`, `in progress` or `done`) and a `Blocked by:` line listing ticket numbers, or `None`.
- Notes and evidence go at the bottom under `## Comments`.
- Triage records the category on a `Category:` line and the triage role on a `Triage:` line, with the label strings from the Triage labels section. `Status:` stays the build state.

**When a skill says "publish to the issue tracker"**: create a file under `.scratch/<feature-slug>/`.
**When a skill says "fetch the ticket"**: read the file at the path or number the user gives.
