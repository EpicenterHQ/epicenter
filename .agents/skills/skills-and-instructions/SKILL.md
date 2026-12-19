---
name: skills-and-instructions
description: Design, write, and maintain skills and agent instructions. Use when the user asks to create, revise, evaluate, or troubleshoot skills or agent instructions.
---

# Skills and instructions

Give agents knowledge, judgment and capabilities they would otherwise lack. Trust them to make decisions they can reliably make from the request and available context.

Preserve the user's personal taste and ways of working. Explain the reasoning behind their preferences so agents can exercise similar judgment in unfamiliar situations.

## Developing a skill

Use [dialectic](../dialectic/SKILL.md) to work through unsettled decisions. Start from what's already established.

**Intent.** Identify what the user wants a future agent to accomplish, when the need arises, and what the agent would struggle to do independently. For an existing skill, understand the behavior the user wants to change.

**Vision.** Show a realistic request and how a good agent would handle it. Make the important decisions visible. Let the user recognize, correct or develop the behavior they want.

**Articulation.** Find the words that would lead a future agent to exercise that judgment. For substantial changes, settle the shape of the guidance before refining individual passages. Show wording in context and preserve expressions the user has chosen.

A single exchange can settle all three. Apply exact edits and approved wording directly.

## Composition

Build small, well-designed pieces of expertise that agents can combine independently. Keep guidance together when it serves the same purpose.

For example, delegation and independent review are separate capabilities. An agent can consult Claude without requesting a review, and obtain an independent review from any available agent. Claude-specific commands belong in a reference within delegation.

This is leaf-like composition. The more capable the composer becomes, the more valuable good primitives become.

## Discovery

Choose recognizable names and preserve useful shared vocabulary. Read neighboring skill descriptions side by side. Describe what each skill contributes and when it becomes useful.

A request may benefit from several skills or none at all.

## Progressive disclosure

Organize knowledge around the decisions it improves.

- **Standing instructions** apply across tasks.
- **Skills** teach independently useful expertise.
- **References** provide specialized knowledge as needed.
- **Links between skills** introduce complementary expertise when it becomes relevant.

Let the expertise determine the form. A philosophy, a worked example and a precise sequence of commands each have their place.

Follow the [file and naming conventions](references/saving.md) when saving a skill.

## Evaluation and maintenance

Consider what an agent would lose without a passage and what its presence might lead the agent to misunderstand.

When guidance leads an agent astray, see whether removing or narrowing it would solve the problem before adding another rule.

Test changes against the motivating request and a nearby case that warrants a different response. Distinguish predicted improvements from observed ones. [Inspect how the skills fit together](references/composition-audit.md) when their guidance overlaps or conflicts.

Skills change often. When the user loves how something is said, or hesitates to let a passage go, offer to keep it as a page of their own writing. The skill can then be rewritten freely.

Learn from excellent outcomes as well as mistakes. Reconsider existing guidance as agents improve, circumstances change and personal preferences evolve.

Bring meaningful discoveries to the user and propose the smallest useful change. Always obtain their approval before changing a skill.
