---
name: skills-and-instructions
description: Design, write, and maintain skills and agent instructions. Use when the user asks to create, revise, evaluate, or troubleshoot skills or agent instructions.
---

# Skills and instructions

What should a future agent be able to do for the user that it would
struggle to do from the request and available context alone?

For an exact edit or settled wording, make the change directly. Still
check what the edit affects. A few words in a description can change
which requests select the skill.

## What belongs in the instruction?

Picture a request the skill should handle and the decision where the
agent needs help. Read the existing guidance in context. What might
the agent get wrong without this passage? What might it get wrong
because of it?

Keep the intent, facts the agent can't recover, and distinctions that
change a decision. A choice that worked once can illustrate a judgment.
Say when it applies. If a particular sequence or format matters to the
outcome, make that requirement explicit.

When an instruction led the agent astray, see whether removing or
narrowing it would solve the problem before adding another rule.

## Work out the change

Use [dialectic](../dialectic/SKILL.md) where the desired behavior is
unsettled. Show an example or compare wording in context when it helps
the user decide. Preserve what they've chosen.

Carry authorized changes through. Read the result as a whole and check
the instructions and skills that depend on what changed.

## Check the lesson

Try the guidance on the request that motivated it. When generalizing
from experience, look for a nearby case where a good agent should act
differently. Can it still tell the difference?

Respect boundaries the user deliberately set. A rule may apply uniformly
because a single mistake would be costly. Bring any proposed exception
to the user before changing that boundary.

## What can we forget?

What would the user lose if a passage or the entire skill disappeared
today? Consider what an agent can now work out independently or recover
elsewhere, what the user would have to explain again, and what mistakes
the instruction prevents. A skill's name can let the user request a
particular kind of help even when the instructions are short.

Sometimes a single distinction carries the value of an entire procedure.
Keep the distinction.

When unsure, replay the request without the passage in a setting where
mistakes have no real consequences. Weigh rare, costly failures even
when a trial goes well. Distinguish predicted effects from observed ones.
A concrete request in the commit message can help someone repeat the
comparison later.

## When you save

Save a skill at `.agents/skills/<name>/SKILL.md`, with `name` and
`description` in its frontmatter. Start the description with what the skill
does, then a sentence beginning “Use when” that names the requests that
should select it. Personal guidance goes in the tracked dotfiles
repository.

A `CLAUDE.md` only imports its sibling with `@AGENTS.md`. Never create one
without that sibling.

When instructions conflict, repeat each other, or skills overlap, read
[composition diagnostics](references/composition-audit.md).
