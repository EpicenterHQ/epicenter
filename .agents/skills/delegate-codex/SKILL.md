---
name: delegate-codex
description: From Claude Code, hand a bounded piece of work to Codex, track it by conversation ID, and bring back a checked result. Use when asked to use, delegate to, or check on Codex, or when settled work is large, repetitive, or can run alongside yours.
---

# Delegate to Codex

You decide and supervise; Codex does one piece and stops. Call it yourself: an
agent in between loses the conversation. Do the work directly when explaining
it would take longer.

## Ask

Say the result you want, what must stay true, and what Codex couldn't know.
Leave the method to Codex. Add a limit only for a real reason, such as another
agent editing the same files. For example:

> price.ts has two money formatters. I want one, with nothing a user sees
> changing. Use your judgment on how. Don't commit. Tell me what you changed,
> how you know it's right, and anything I should decide.

## Start

Give each job its own new folder and write the request to `brief.md` there.
Then run this in background Bash, one call per job. Keep `cd` on its own line,
or the saved process number can be the shell's and stopping misses Codex:

```bash
J=~/.local/state/codex-jobs/2026-12-01-one-formatter
cd ~/Code/project || exit
codex exec -m gpt-6.2-sol -c model_reasoning_effort=medium \
  --json -o "$J/result.md" - < "$J/brief.md" >> "$J/events.jsonl" 2>> "$J/stderr.log" &
echo $! > "$J/pid"; wait $!
```

- Use Sol, with more effort for harder work. Try `gpt-6.2-astra` if Sol
  struggles. Current names are in `~/.codex/models_cache.json`.
- Add `--worktree` when edits could collide with other work. The copy starts
  from the last commit, without uncommitted changes or installed dependencies.
- Never add `--ephemeral`; it makes the job impossible to continue.
- For live web research, add `-c web_search=live`. For browser tools, read
  [browser jobs](references/browser.md).

## Supervise

```bash
bash "<this skill's folder>/scripts/jobs.sh"            # every job
bash "<this skill's folder>/scripts/jobs.sh" formatter  # matching names
```

It prints each job's state, conversation ID, folder, and latest activity. You
are notified when a job exits, so look in between only for a reason. To stop
one, run `kill -INT "$(cat "$J/pid")"`. Jobs stop when the Claude session ends;
they show as `interrupted` and can be continued.

## Continue

Send corrections and follow-ups to the same conversation, by ID, once it is no
longer running. Change to the folder `jobs.sh` printed first: a resumed job
works wherever you run it, so from the main folder it would edit the main copy.
Number each round so an old answer can't pass for a new one.

```bash
cd "<folder>" || exit
codex exec resume "<id>" -m gpt-6.2-sol -c model_reasoning_effort=medium \
  --json -o "$J/result-2.md" - < "$J/brief-2.md" >> "$J/events.jsonl" 2>> "$J/stderr.log" &
echo $! > "$J/pid"; wait $!
```

## Check and bring it in

Look at the result itself, in proportion to the risk: read the diff, rerun the
checks, open the source. Codex's report says where to look.

To bring in a worktree's changes, mark the new files you accept with
`git -C "<folder>" add -N -- <paths>`, then apply
`git -C "<folder>" diff --binary HEAD -- <paths>` to the main copy with
`git apply --check` and `git apply`. Remove the worktree once its changes are in.
Tell the user what changed, what you checked, and what is left.
