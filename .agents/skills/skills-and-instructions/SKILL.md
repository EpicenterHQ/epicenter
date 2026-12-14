---
name: skills-and-instructions
description: Design, write, and maintain skills and agent instructions. Use when the user asks to create, revise, evaluate, or troubleshoot skills or agent instructions.
---

# Skills and instructions

What should a future agent be able to do for the user that it would
struggle to do from the request and available context alone?

For an exact edit or settled wording, make the change directly.

When designing behavior, picture a request the skill should handle.
Understand the outcome and the moment where the agent needs help.
Read existing guidance in context to see what already works and what
might lead the agent astray.

## Decide what belongs in the instruction

A passage earns its place by changing what an agent does. Ask both what
the agent might get wrong without it and what it might get wrong because
of it.

Keep the intent, facts the agent can't recover, and distinctions that
change a decision. Say when a lesson applies. A choice that worked once
can illustrate the judgment without becoming the rule. If a particular
sequence or format matters to the outcome, make that requirement explicit.

Prefer removing the instruction causing a mistake to adding another
instruction to counter it. Sometimes the agent already had what it needed.

## Work out the change

Use [dialectic](../dialectic/SKILL.md) where the desired behavior is
unsettled. Show what the agent would do on a realistic request. If the
choice turns on wording, put the alternatives in context. An outline
can help when the question is how the parts fit together. Follow the
user's lead on how closely they want to work through the text.

Preserve what the user has chosen. Carry authorized changes through and
read the result as a whole, including what other skills will inherit.

## Check the lesson

Try the proposed guidance on the request that motivated it. When
generalizing a lesson, look for a nearby case where a good agent should
act differently. Can it still tell the difference? Narrow or remove
wording that forces the same response to both. Distinguish a predicted
effect from an observed one when reporting what changed.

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
