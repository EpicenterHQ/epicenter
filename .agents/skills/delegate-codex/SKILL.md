---
name: delegate-codex
description: Hand a bounded piece of work to Codex and bring back a checked result, from Antigravity, Claude Code, or any shell. Use when asked to use, delegate to, or check on Codex, or when settled work is large or can run alongside yours.
---

# Delegate to Codex

Say the result you want, what must stay true, and what Codex couldn't know.
Leave the method to it, and check the result itself.

## Four primitives on the shared Codex server

Whenever `epicenter serve` is running, drive Codex through its four
caller-agnostic primitives. The thread runs on the shared daemon (so it
outlives any turn), folds under Running → errands in the Codex UI, and surfaces
approvals or questions to the user.

1. **`delegate`** — start a thread and get its `id`:
   ```sh
   id=$(epicenter codex delegate "$(jq -n --arg project "$PWD" --rawfile brief brief.md \
     '{project: $project, brief: $brief, model: "gpt-6.3-astra", effort: "high"}')" | jq -r '.id')
   ```
   Default to `model: "gpt-6.3-astra"` and `effort: "high"` (delegated work is
   usually specialist review, debugging, or architecture). Use `gpt-6.1-sol` for
   mechanical or parallel batch jobs, `xhigh` only for unusually hard problems,
   and never `ultra` or `persistent` unless the user explicitly asks (they burn
   usage limits quickly). Run `epicenter codex models` for live model and effort
   IDs. Keep review briefs explicitly read-only, and run write jobs in an
   isolated worktree when another session shares the checkout.

   Optional `approve`: array of `server.tool` MCP tools Codex may call without
   asking; Codex refuses unapproved MCP tools in an unwatched chat — approve
   typing, clicking, or form tools only for a change the user approved.

2. **`wait`** — wait for `finished`, `needsYou`, `archived`, or `running` (on
   timeout, default 300s, max 3600s):
   ```sh
   epicenter codex wait "$(jq -n --arg id "$id" '{id: $id}')"
   ```
   If `state` is `needsYou`, tell the user the thread is waiting in the Codex
   app and wait again after they respond. If `state` is `running`, call `wait`
   again or `steer` it.

3. **`steer`** — send a follow-up to the open delegated thread (steers a
   running turn in place, queues a new turn when idle, or pass `interrupt: true`
   to stop and redirect):
   ```sh
   epicenter codex steer "$(jq -n --arg id "$id" --arg text "$followup" '{id: $id, text: $text}')"
   ```
   After `steer`, pass `afterTurnId` (the previous `turnId` from `wait`) to the
   next `wait` call so it waits for the new turn instead of returning the
   previous answer.

4. **`finish`** — close and archive the thread once you have checked its result
   (pass `interrupt: true` to stop and discard a running thread):
   ```sh
   epicenter codex finish "$(jq -n --arg id "$id" '{id: $id}')"
   ```

## Fallback without Epicenter

When `epicenter serve` is unavailable (for example on another machine), run
`codex exec -m gpt-6.3-astra -c model_reasoning_effort="high"` with the prompt
on stdin and output in a log. Continue with
`codex exec resume <id>` (never `--last`, which may pick another session's job,
and never `--ephemeral`, which prevents resuming), from the working folder or
worktree. Approve any needed MCP tool with
`-c 'mcp_servers.<server>.tools.<tool>.approval_mode="approve"'`.
