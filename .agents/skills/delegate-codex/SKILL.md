---
name: delegate-codex
description: Hand a bounded piece of work to Codex and bring back a checked result, from Antigravity, Claude Code, or any shell. Use when asked to use, delegate to, or check on Codex, or when work benefits from independent specialist judgment.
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
     '{project: $project, brief: $brief}')" | jq -r '.id')
   ```
   Optional fields: `model`, `effort` (run `epicenter codex models` for live
   IDs; omitted fields inherit `~/.codex/config.toml`), and `approve` (array of
   `server.tool` MCP tools to approve for this thread — this adds overrides on
   top of existing Codex config rather than restricting already-approved tools;
   approve write or browser-action tools only for a change the user approved).
   Delegated chats inherit Codex's configured sandbox and approval policy, so
   state **read-only** explicitly in review briefs.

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
   Match the next `wait` call to `steer`'s `mode`:
   - `steered` — continues the same turn; **omit `afterTurnId`** or `wait` will
     ignore that turn even after it completes.
   - `queued` — starts a new turn; pass the previous `turnId` as `afterTurnId`
     if known.
   - `interrupted` — starts a new turn; pass `interruptedTurnId` as
     `afterTurnId`.

4. **`finish`** — close and archive the thread once you have checked its result
   (pass `interrupt: true` to stop and discard a running thread):
   ```sh
   epicenter codex finish "$(jq -n --arg id "$id" '{id: $id}')"
   ```

## Fallback without Epicenter

When `epicenter serve` is unavailable (for example on another machine), run
`codex exec` with the prompt on stdin and output in a log. Continue with
`codex exec resume <id>` (never `--last`, which may pick another session's job,
and never `--ephemeral`, which prevents resuming), from the working folder or
worktree. Approve any needed MCP tool with
`-c 'mcp_servers.<server>.tools.<tool>.approval_mode="approve"'`.
