# Browser jobs

`codex exec` refuses MCP tools that need approval, so approve them for the one
run. Approving them in `~/.codex/config.toml` would grant every Codex session.

```bash
server=personal_browser
A=(); for t in browser_navigate browser_snapshot browser_find browser_wait_for \
  browser_click browser_tabs browser_take_screenshot; do
  A+=(-c "mcp_servers.$server.tools.$t.approval_mode=\"approve\""); done
```

Set `server` to the browser server configured for the account the job needs, and
add `"${A[@]}"` to the `codex exec` command. Typing, forms, and dialogs are left
out so the job can look around without entering anything; add those tools only
for a change the user approved.

Give page addresses directly. Name any buttons Codex must not click. Tell it
to work in its own tab and to stop at a login, password, two-factor prompt, or
captcha: those, new accounts, and secrets stay with the user.
