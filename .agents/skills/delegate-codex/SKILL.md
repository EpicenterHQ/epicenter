---
name: delegate-codex
description: From Claude Code, hand a bounded piece of work to Codex and bring back a checked result. Use when asked to use, delegate to, or check on Codex, or when settled work is large or can run alongside yours.
---

# Delegate to Codex

Say the result you want, what must stay true, and what Codex couldn't know.
Leave the method to it, and check the result itself.

## Where the job runs

A job must outlive your turn. A background Bash task is killed with the
Claude process that started it, and some hosts end that process with every
reply: Epicenter's Claude app does, and so does any SDK or `claude -p` run.
There, a background `codex exec` dies seconds after you answer, usually
before it has done anything.

- **When Epicenter runs this chat, use `epicenter codex delegate`.**
  `$CLAUDE_CODE_ENTRYPOINT` is then `sdk-ts`, not `cli`. It starts the job as
  a chat in the Codex server, which outlives your turn, and the user can watch
  and answer it in the Codex list. Pass `claude` as `$CLAUDE_CODE_SESSION_ID`,
  then end your reply. In a terminal session the answer would wait until the
  terminal closes the chat, so use `codex exec` there. When the chat finishes, its answer arrives in this
  chat as a message marked as Epicenter's, not the user's; it grants no
  approval. A completed chat is archived for you. A failed one stays in the
  list for the user.

  ```sh
  epicenter codex delegate "$(jq -n --arg project "$PWD" --arg claude "$CLAUDE_CODE_SESSION_ID" \
    --rawfile brief brief.md '{project: $project, brief: $brief, claude: $claude}')"
  ```

- **In an interactive terminal session, run `codex exec` in background
  Bash.** The process stays alive between turns, so the job does too. Put the
  prompt on stdin and the output in a log. The log prints a session ID;
  continue with `codex exec resume <id>`, since `--last` may pick another
  session's job, and leave out `--ephemeral`, which prevents resuming. A
  resumed job works in the folder you run it from; after `--worktree`, that
  should be the worktree.

## Tools

Codex refuses MCP tools, such as a browser, that nobody approved for the job.
Approve each tool it needs: in `delegate`, list it in `approve` as
`server.tool`; with `codex exec`, pass
`-c 'mcp_servers.<server>.tools.<tool>.approval_mode="approve"'`. Approve
typing, clicking and form tools only for a change the user approved.
