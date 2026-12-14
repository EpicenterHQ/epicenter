---
name: learn-from-corrections
description: Review a correction to understand what was avoidable and what a future agent should know. Use when explicitly invoked for this review. Ordinary corrections during a task do not select it.
---

# Learn from corrections

A user can discover a lasting preference through a good draft. An agent
can also overlook a clear instruction that needs no revision. Judge
the past decision and the value of remembering separately.

## What could the agent reasonably have known then?

Understand what the user wanted at the time. If the purpose is unclear,
use [dialectic](../dialectic/SKILL.md) to make your reading easy to
recognize and correct. Carry forward what's settled.

Read the relevant conversation before asking the user to reconstruct it.
For a Codex thread, use `read_thread` when available and follow pagination
through the correction and resolution. Use later turns to understand what
happened. Judge the original decision only on what was knowable then.

Verify which skills the agent used and what other instructions were active.
Recover the wording in effect then where possible. An available skill may
never have been used. Using it doesn't establish that it caused the mistake.

A disagreement is evidence to investigate. Connect the correction to the
agent's decision and show enough evidence for the user to judge your
reading. Say where the record leaves you uncertain.

## What would be valuable for a future agent to know now?

Consider what the user has since clarified, what still applies, and what
a future agent can recover. Distinguish a choice for this task from a
preference the user wants carried forward. If that distinction matters
and remains unclear, ask before making the choice permanent.

If the agent missed existing guidance, check whether it could see it,
selected the relevant skill, received conflicting instructions, or
failed to follow a clear rule. Check the references, scripts, or
configuration that govern the behavior where relevant.

## Act on the evidence

Put a durable lesson where future agents will look for it. A personal
preference may belong in the user's records. For a skill change, use
[skills-and-instructions](../skills-and-instructions/SKILL.md) to make
and check the change at its source. Sometimes nothing needs saving.

Respect a request for diagnosis or a proposal only. Carry authorized
changes through and explain what they affect.

To test whether the original mistake was avoidable, compare responses
using the same information available before the correction. To test
future guidance, use today's context. Show exact wording when it matters
and say what remains untested.
