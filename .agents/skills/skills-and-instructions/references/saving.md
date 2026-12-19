# When you save

Save a skill at `.agents/skills/<name>/SKILL.md`, with `name` and
`description` in its frontmatter. Start the description with what the skill
does, then a sentence beginning “Use when” that names the requests that
should select it. Personal guidance goes in the tracked dotfiles
repository.

A `CLAUDE.md` only imports its sibling with `@AGENTS.md`. Never create one
without that sibling.

When instructions conflict, repeat each other, or skills overlap, read
[composition diagnostics](composition-audit.md).
