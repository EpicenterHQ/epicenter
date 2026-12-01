---
name: delegate-codex
description: From Claude Code, hand a bounded piece of work to Codex and bring back a checked result. Use when asked to use, delegate to, or check on Codex, or when settled work is large or can run alongside yours.
---

# Delegate to Codex

Run `codex exec` yourself in background Bash, with the prompt on stdin and the
output in a log. Say the result you want, what must stay true, and what Codex
couldn't know. Leave the method to it, and check the result itself.

- The log prints a session ID. Continue that job with `codex exec resume <id>`,
  since `--last` may pick another session's job, and leave out `--ephemeral`,
  which prevents resuming.
- A resumed job works in the folder you run it from. After `--worktree`, that
  should be the worktree.
- Browser and other MCP tools are refused unless approved for the run:
  `-c 'mcp_servers.<server>.tools.<tool>.approval_mode="approve"'` for each
  tool. Approve typing and form tools only for a change the user approved.
