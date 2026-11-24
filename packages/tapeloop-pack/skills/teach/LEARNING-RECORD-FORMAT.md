# Learning records

Learning records live in `learning/learning-records/`, numbered `0001-<slug>.md`, `0002-<slug>.md` and so on (find the highest number and add one). Create the folder when the first record is written.

They are to learning what ADRs are to a design: lessons and insights that steer later sessions. They decide what is within reach to teach next.

## Template

```md
# {What was learned or established}

{1 to 3 sentences: what the user now understands (or already knew), and why it changes what to teach next.}
```

That is the whole format. Add these only when they help:

- **Status**: `superseded by LR-NNNN`, when a later record corrects this one.
- **Evidence**: how the user showed it (an exercise passed, a waveform read correctly, a bug found in their own test).
- **Implications**: what it opens or rules out for later sessions.

## When to write one

1. The user **showed** they understand something that matters: used it correctly, not only heard it.
2. The user said what they **already know**, and how well ("I write Verilog at work; never touched cocotb").
3. A **misconception was corrected** ("I thought `clock_hz` set the harden's timing target"). These predict the next stumbles.
4. The **mission shifted** because of what they learned. Update `MISSION.md` too.

Not a record: material only covered, a term already in the glossary, a diary of the session.

## Superseding

When a later record contradicts an earlier one, mark the old one `Status: superseded by LR-NNNN` rather than deleting it: how understanding changed is itself useful.
