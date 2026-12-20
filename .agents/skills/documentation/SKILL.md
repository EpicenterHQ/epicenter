---
name: documentation
description: Write and maintain documentation for people using or changing code. Use when asked to “document this”, explain code, write a README, add JSDoc or code comments, update docs after a change, or resolve duplicate or conflicting docs.
metadata:
  author: epicenter
  version: '1.0'
---

# Documentation

**What does the reader need to know to use or change this safely?**

Walk through the reader's task using the current code. Where would they
hesitate, make a wrong assumption or have to read the implementation to
find out what happens next?

Put the answer where that question arises.

## Folder READMEs

Explain what this folder owns and where that responsibility ends.
If the relationships are hard to see, trace one real operation through
the files a reader would need to understand or change.

## Decisions sections

What might a future contributor undo because they can't see why it matters?

Use the `## Decisions` section of the README beside the code. Open each
entry with the rule. Explain what it protects and where a tempting alternative
would fail. Verify the rule against the code and update both together.
Keep unbuilt proposals separate.

## JSDoc and comments

Use JSDoc to answer questions the signature leaves open. What changes
when I call this? What can I assume after a failure? Show a realistic
call when that answers the question more clearly.

A maintainer can see exactly what a line does and still have no idea why
it's there. Leave the reason beside the line when it would change how
someone edits it.

## Keeping guidance current

Keep the full explanation near the code it governs. A short reminder at
another entry point can save a reader a trip. Link back when two copies
would need to change together.

Check conflicting advice against the implementation and the user's intent.
If they disagree, surface the discrepancy. Leave historical records intact.

Follow the [project writing conventions](../../../AGENTS.md#writing-conventions).
