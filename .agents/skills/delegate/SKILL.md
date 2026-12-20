---
name: delegate
description: "Assign work to another agent and follow it through completion. Use when asked to consult, ask, instruct or follow up with another agent, including Claude Code, Fable, Opus, Codex, GPT, Antigravity or Gemini Neon. For a prompt the user will launch themselves, use handoff."
---

# Delegate

“How would you ask Fable?” and requests for a prompt end with a draft
for the user. Show the wording and stop there, even if you have enough
context to send it. For “What would Fable think?” give your own clearly
labeled estimate. Neither request authorizes contacting the agent.

When asked to get another agent’s opinion on a proposal, design or
implementation, use [independent-review](../independent-review/SKILL.md)
to shape the consultation. “Ask Fable what it thinks of this plan” counts.

Keep the requested harness, model and effort. If unavailable, tell the user before
substituting. Use a native subagent when explicitly requested. For a visible
project review on Studio, prefer Epicenter. For edits or capabilities the action
lacks, use the relevant reference. Only start workers when authorized.

- [Codex](references/codex.md) covers sandbox, images, steering, follow-up and closing threads.
- [Claude Code](references/claude.md) covers model IDs, edits and the direct CLI.
- [Antigravity](references/antigravity.md) covers Gemini model IDs and direct execution.

## A visible assignment

You own each chat you delegate. Keep its app and ID together until you
call `finish`. A finished turn may still need a follow-up.

Capture the absolute project path before changing directories. Set `app` to
`codex`, `claude` or `antigravity`. Check available actions and models
from the Epicenter home with `epicenter "$app"` and `epicenter "$app" models '{}'`.
Include any requested model in the JSON.
Antigravity includes effort in its model ID. For independent review, give a
self-contained brief with evidence to inspect, no edits and no delegation.

```sh
project="$PWD"
cd ~/Epicenter
id=$(epicenter "$app" delegate "$(jq -n --arg project "$project" --arg brief "$brief" --arg model "${model:-}" \
  '{project:$project,brief:$brief} + (if $model=="" then {} else {model:$model} end)')" | jq -er .id) || exit 1
epicenter "$app" wait "$(jq -n --arg id "$id" '{id:$id}')"
```

Wait again on running. On needsYou, show the user the chat at
`/apps/<app>/#/c/<id>`. Verify the final status, answer and any diff.
Check a truncated answer in the chat. Check the inbox before repeating
an uncertain start or using another route. A retry can create two workers.

After reviewing the result, call `finish` in the same app before reporting
back, including for failed or discarded work you have resolved. Do this even
if you read the answer through `chat`. Leave the chat open while work,
a follow-up, a question or an approval is pending. If closing fails, check
the reason and report anything still unresolved.

```sh
epicenter "$app" finish "$(jq -n --arg id "$id" '{id:$id}')"
```
