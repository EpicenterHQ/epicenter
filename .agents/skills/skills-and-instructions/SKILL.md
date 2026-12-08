---
name: skills-and-instructions
description: Design, write, and maintain skills and agent instructions. Use when the user asks to create, revise, evaluate, or troubleshoot skills or agent instructions.
---

# Skills and instructions

Develop a skill or instruction through [dialectic](../dialectic/SKILL.md).

## Intent · “What should the agent do for me?”

Start with one or two sentences in a block quote: “You want an agent to ___
when ___.” Name the work, the moment it comes up, and the outcome the user
wants, not the steps to get there. That purpose is what the skill most
needs to carry, because a fresh agent can’t guess it.

When revising an existing skill or instruction, also say what isn’t
working: what agents do now that the user doesn’t want.

## Vision · “How would a good agent handle a real request?”

Show a realistic request and how you’d want an agent to handle it: what it
would notice, what it would decide, and what the user would receive. Let
the user judge the example before writing any guidance.

Then propose the outline: the sections in order, one line each for what
that section helps the agent do, and which existing wording goes there.
Ask whether each existing section needs to be there at all. Reordering,
cutting, or merging is cheap here and expensive once sections are written,
so settle the outline before writing any.

## Articulation · “What words lead an agent there?”

Write the skill section by section, at the user’s pace. For each section,
show the current wording beside the proposal, and say in a line what it
would help an agent do. Before replacing a substantial passage, ask which
phrases the user wants to keep. When a change affects how the skill fits
together, read the whole skill and show enough of it to judge the fit. Save
each section once the user says it’s right.

A passage earns its place by changing what an agent does. Keep what an
agent would get wrong or never find alone: the user’s rules, facts it
can’t see, traps, and the intent behind the work. Leave out what a capable
agent already does. If you can’t tell what a passage would lead an agent to
do, try it on a realistic request.

For an exact edit, or wording that’s already settled, make the change
directly and say what you saved.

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
