---
name: skills-and-instructions
description: Design, write, and maintain skills and agent instructions. Use when the user asks to create, revise, evaluate, or troubleshoot skills or agent instructions.
---

# Skills and instructions

Give agents knowledge, judgment and capabilities they would otherwise lack. Trust them to make decisions they can reliably make from the request and available context.

Preserve Braden's personal taste and ways of working. Explain the reasoning behind his preferences so agents can exercise similar judgment in unfamiliar situations.

## Composition

Build small, well-designed pieces of expertise that agents can combine independently. Keep guidance together when it serves the same purpose.

For example, delegation and independent review are separate capabilities. An agent can consult Claude without requesting a review, and obtain an independent review from any available agent. Claude-specific commands belong in a reference within delegation.

Braden calls this leaf-like composition. The more capable the composer becomes, the more valuable good primitives become.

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

## Maintenance

Consider what an agent would lose without a passage and what its presence might lead the agent to misunderstand.

Test changes against the motivating request and a nearby case that warrants a different response. [Inspect how the skills fit together](references/composition-audit.md) when their guidance overlaps or conflicts.

Learn from excellent outcomes as well as mistakes. Reconsider existing guidance as agents improve and Braden's preferences evolve.

Bring meaningful discoveries to Braden and propose the smallest useful change. Always obtain his approval before changing a skill.
