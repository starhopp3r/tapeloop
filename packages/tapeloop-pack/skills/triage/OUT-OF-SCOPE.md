# Out of scope

Rejected requests are recorded so the reason is not lost and the same request is not argued again.

- **Light process**: one line under the spec's `## Out of scope`: the request, the reason, and the issue number if there is one.
- **Full process**: one file per concept in `.out-of-scope/` at the project root, committed with the project.

## The file (full)

Named for the concept in kebab case (`uart-config-port.md`, `second-pwm-channel.md`), so the folder reads as a list of what this chip does not do. Write it like a short design note, for someone who meets it for the first time:

```markdown
# A second PWM channel

This design drives one PWM output.

## Why this is out of scope

A second channel needs eight more duty bits, and the eight `ui` pins and the one spare `uio` pin are taken by the first channel and its enable. It would need a serial load or a second tile; the user chose one tile and parallel loading (spec, Decisions and assumptions).

## Earlier requests

- #12: "Add a second channel"
```

The reason is lasting: the pin budget, the tile budget, an agreed decision. "Not now" is a deferral, not a rejection: leave it open instead.

## When to read it

In step 1 of triaging an item, read every file (or the spec's section). Match by what is asked for, not the words: "two outputs with different duty" matches `second-pwm-channel.md`. On a match, tell the user: "This looks like `.out-of-scope/second-pwm-channel.md`, rejected because …; still the same view?" They may confirm (add the issue to Earlier requests and close it), reconsider (delete or change the file and triage as usual), or say it is different (triage as usual).

## When to write it

Only when an **enhancement** is rejected. A request closed because the behaviour **already exists** is not recorded here: the closing comment points to where it lives. Check for an existing file first and add to it rather than writing a second one. Comment on the issue with a link to the file, then close it with the `wontfix` label.
