---
name: learn-from-corrections
description: Investigate whether a correction in a conversation reveals an avoidable mistake and whether changing a skill would help. Use when explicitly invoked for this review. Ordinary corrections during a task do not select it.
---

# Learn from corrections

What could the agent reasonably have understood or done differently
before the user corrected it? Use the conversation to decide whether
changing a skill would help a future agent in the same situation.

## Reconstruct the decision

Understand what the user wanted to accomplish at that point. If the
purpose is unclear, use [dialectic](../dialectic/SKILL.md) to make your
reading easy to recognize and correct. Carry forward what's settled.

Read the relevant conversation through the available tools before asking
the user to reconstruct it. For a Codex thread, use `read_thread` when
available and follow pagination through the correction and resolution.
Separate what was knowable at the time from what emerged later.

Verify which skills the agent actually used and what other instructions
were active. Recover the wording in effect then where possible. A skill
being available doesn't mean it was used. Using it doesn't establish
that it caused the mistake.

## Decide what the correction teaches

Connect the user's correction to the agent's decision and the evidence
that might explain it. Show enough of that evidence for the user to
judge your reading. Say where the record leaves you uncertain.

A user discovering a preference by reacting to a draft can be a good
outcome. Preserve the opportunity for that discovery. If the agent
missed an existing preference, check whether it could see it, selected
the relevant skill, received conflicting guidance, or failed to follow
clear instructions. Each calls for a different response. A correction
alone doesn't justify a new rule.

## Follow the evidence

Check where the behavior is governed, including references, scripts,
configuration and surrounding instructions. Explain when the cause lies
outside the skills or when no change is warranted.

For justified skill changes, use
[skills-and-instructions](../skills-and-instructions/SKILL.md) to make
and check the change at its source. Respect a request for diagnosis or
a proposal only. Otherwise carry authorized edits through.

When comparing responses, keep the inputs the same and use only the
context available before the correction. Explain what changed and how
it would affect that decision. Show exact wording when it matters to
the diagnosis. Say what remains untested.
