---
name: delegate-claude
description: Ask Claude Code a question or hand it bounded work and check the result. Use when asked to consult Claude, Claude Code, Fable, Fable 5.2 or Opus, including requests like “get Fable’s take” or “have Opus review this”. Also use when a decision turns on reasoning or taste.
---

# Delegate to Claude

Honor the requested model. Use `claude-fable-5-2` for Fable or Fable 5.2 and
`claude-opus-5-5` for Opus or an unspecified Claude model. If a requested
version is unavailable, report that before substituting another.

Run `claude -p --model "$model" --effort high --output-format json` from
the folder Claude should work in, with the prompt on stdin. Say the question or
result, what must stay true, and what Claude couldn't know. Leave the method to
it, and check the result itself.

- Prefix it with `env -u ANTHROPIC_API_KEY -u ANTHROPIC_AUTH_TOKEN -u ANTHROPIC_BASE_URL`
  so it uses the subscription login, and add `--setting-sources project
  --strict-mcp-config` so personal settings and connected services can't give
  it more than you meant to.
- For a question, add `--tools Read,Glob,Grep,WebSearch`, which cannot edit. For
  work, add `--permission-mode acceptEdits` and an `--allowedTools` entry for
  each command it needs; anything else is refused and listed in
  `permission_denials`.
- Continue with `--resume <session_id>` from the same folder. Leave the folder
  alone while Claude works in it.
