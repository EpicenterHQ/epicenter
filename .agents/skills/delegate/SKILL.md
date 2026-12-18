---
name: delegate
description: "Launch, supervise and verify work by another agent. Use when asked to consult Codex, GPT, Claude Code, Fable, Opus, Antigravity, Gemini Neon or Pi, assign work to another agent or follow up on a live assignment. For a prompt the user will launch themselves, use handoff."
---

# Delegate

Keep the requested harness, model and effort. If unavailable, tell the user before
substituting. Use a native subagent when explicitly requested. For a visible
project review on Studio, prefer Epicenter. For edits or capabilities the action
lacks, use the relevant reference. Only start workers when authorized.

- [Codex](references/codex.md) covers sandbox, images, steering, follow-up and closing threads.
- [Claude Code](references/claude.md) covers model IDs, edits and the direct CLI.
- [Antigravity](references/antigravity.md) covers Gemini model IDs and direct execution.
- [Pi](references/pi.md) covers review and interactive coding.

## A visible assignment

Capture the absolute project path before changing directories. Set `app` to
`codex`, `claude`, `antigravity` or `pi`. Check available actions and models
from the Epicenter home with `epicenter "$app"` and `epicenter "$app" models '{}'`
(Pi lists models in `inbox`). Include any requested model in the JSON.
Antigravity includes effort in its model ID. For independent review, give a
self-contained brief with evidence to inspect, no edits and no delegation.

```sh
project="$PWD"
cd ~/Epicenter
epicenter "$app" delegate "$(jq -n --arg project "$project" --arg brief "$brief" --arg model "${model:-}" \
  '{project:$project,brief:$brief} + (if $model=="" then {} else {model:$model} end)')"
# Keep app and returned id together.
epicenter "$app" wait "$(jq -n --arg id "$id" '{id:$id}')"
```

Wait again on running. On needsYou, show the user the chat at
`/apps/<app>/#/c/<id>`. Verify the final status, answer and any diff.
Check a truncated answer in the chat. Check the inbox before repeating
an uncertain start or using another route. A retry can create two workers.
