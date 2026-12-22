---
name: skills-and-instructions
description: "Write a skill with the user, from what it's for down to its prose, one section at a time. Use when the user asks to create, rewrite, revise or evaluate a skill or agent instructions."
---

# Skills and instructions

Write a skill with the user: settle what it’s for, lay out its larger pieces, then write it section by section until each part reads right, so it carries what the user values.

Say what a future agent should be able to do with the skill and when it will need it. Put it plainly so the user can correct it until it's right. The description says the same in two sentences: first what the skill does, then one beginning "Use when" that names the requests that should load it.

Lay out the sections and what each one does, so the user can see the skill before reading its prose. Put what every use needs in the skill, and what only some uses need in a reference it links to.

Show the prose as it will read, a section at a time, and let the user lock each one. A short skill can come all at once. Keep the words the user chose.

Ask before changing a skill. To rewrite one, use [rethink](../rethink/SKILL.md): draft it from empty as `<name>-new.md` beside the old `SKILL.md`, treat the old one as evidence, and swap it into place and commit once every section is locked. If the user would miss a passage the new skill no longer needs, offer to keep it as a page of their own writing. After renaming or removing a skill, a reference or a heading, run `bun .agents/skills/skills-and-instructions/scripts/audit-skill-links.ts` from the repository root to find the links it broke.

Before adding to `AGENTS.md`, check that it is true on every task and that the code or a skill's description doesn't already say it.
