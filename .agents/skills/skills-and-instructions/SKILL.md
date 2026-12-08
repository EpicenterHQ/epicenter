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

## Where the guidance goes

Update an existing skill or instruction file when it already covers the work.
Use this table to decide where new material belongs.

| Material | Where it goes |
|---|---|
| Instructions that apply across tasks | AGENTS.md |
| Guidance for a recurring kind of work | A skill |
| Project architecture and current rules | The relevant README and its `## Decisions` |
| What was tried, kept, or turned down, and why | `docs/history.md` |
| Supporting detail needed in particular situations | References |
| Reusable code for repetitive or fragile steps | Scripts |
| Advice specific to the current work | The task itself |

Link to guidance already covered elsewhere so the agent can find it.

## File conventions

Save project skills in `.agents/skills/<name>/SKILL.md`. Use lowercase,
hyphenated names and YAML frontmatter containing `name` and `description`.

Start the description with what the skill does. Begin the second sentence
with "Use when" and name the requests or situations that should select it.
Begin the body with the guidance itself.

Put supporting detail in references and explain when to read them.

Keep durable personal guidance in the tracked dotfiles repository.

When importing a skill, inspect its scripts, dependencies, and external
actions before using it. Identify the tools and credentials it needs.

`AGENTS.md` is the canonical instructions file: constraints that apply across
tasks, and routing to specialized guidance. Architecture, API examples,
migration status, and decision history belong in READMEs and
`docs/history.md`, where they can be checked against the code.

- A `CLAUDE.md` is a compatibility shim for Claude Code: it imports its sibling
  with `@AGENTS.md`, plus rare Claude-specific notes. Never create one without
  a sibling `AGENTS.md`.
- Add a nested `AGENTS.md` only for a local constraint that must apply to every
  edit beneath it, never as an index or README substitute, and give it a
  sibling `CLAUDE.md` shim.

## Keep technical guidance grounded

When revising technical guidance or upgrading a dependency, recheck the
affected API claims against official documentation and the installed types
or behavior. Link factual claims to their sources beside the guidance.
Distinguish a source's advice from the project's chosen convention.

For examples that claim to detect mistakes, introduce an intentional mistake
and verify that the documented command fails for the intended reason. Keep
historical context separate from current instructions. Recheck the affected
guidance when it changes; ordinary maintenance does not need a standing audit.

## Optional reference

- Read [composition diagnostics](references/composition-audit.md) when
  investigating broken links, conflicting instructions, repeated guidance,
  or overlapping skill descriptions.
