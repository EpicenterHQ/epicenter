---
name: delegate
description: "Ask another agent for its judgment or hand it work, and report back what it found. Use when asked to ask, consult, instruct or follow up with another agent or model, including Fable, Opus, Claude Code, Codex, GPT, Antigravity or Gemini, or for a second opinion, an independent or adversarial review, or to have someone challenge or evaluate an approach. For a prompt the user will send themselves, use handoff."
---

# Delegate

Ask the agent, model and effort the user named. If one isn't available, say
so before substituting.

The other agent sees only the brief; [handoff](../handoff/SKILL.md) says how
to write one. For an opinion, leave your own answer out so it forms its own.
For a design, ask what it would build with nothing there, as
[rethink](../rethink/SKILL.md) describes.

Ask read-only unless the user asked for edits:

```sh
# Codex or GPT. Omit -m for the user's default model.
codex exec -s read-only -m "$model" -c model_reasoning_effort=high - < "$brief"

# Claude. Fable is claude-fable-5-2, Opus is claude-opus-5-5. `env -u` makes it
# use the subscription login, not an API key. The two settings flags keep
# personal settings and connected services from giving it more than you meant.
env -u ANTHROPIC_API_KEY -u ANTHROPIC_AUTH_TOKEN -u ANTHROPIC_BASE_URL \
  claude -p --model "$model" --effort high --output-format json \
  --setting-sources project --strict-mcp-config \
  --tools Read,Glob,Grep,WebSearch < "$brief"

# Antigravity or Gemini. Pick a live ID from `agy models`; effort is part of it.
agy --mode plan --sandbox --model "$model" --output-format json -p "$(cat "$brief")"
```

For edits the user asked for, switch to the agent's write mode
(`-s workspace-write`, `--permission-mode acceptEdits` with `--allowedTools`,
or `--mode accept-edits`) and name the files that are its to change.

To follow up, resume that conversation by its ID. Never resume "the most
recent" one: other sessions run here too, and the newest may not be yours.

Check the answer against the source before you repeat it. Ask again only
while another round could change the decision, and stop when all that's left
is asking for agreement. Say "agreed" only if every reviewer explicitly
backed that version.

Exercise your own judgment. When a disagreement could change the
decision, explain what it turns on and give your recommendation.
