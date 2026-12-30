---
name: handoff
description: "Write a prompt that lets an agent who saw none of this chat carry the work on. Use when asked for a handoff, a continuation prompt, a prompt to paste into a new chat or give to another agent, or how you would ask an agent something. For a request to contact the agent, use delegate."
---

# Handoff

The next agent sees only the prompt. Give it what it would otherwise lose:
what the work is for, where it stopped and why it went this way. Point at
files it can read instead of copying them in, and leave the transcript out.

Name the few files, commits or docs to open first, with a line on why each
matters. Then write down what no file holds: what the user reacted to, what
was tried and dropped, and what they would recognize as right.

Make clear what the user decided, what actually changed and what remains
open. A suggestion isn't a decision, and approval isn't proof it shipped.
Point to the evidence for consequential changes or say what's unverified.

Name the next useful step. If the user authorized a proposal but not the
change itself, carry that boundary forward.
