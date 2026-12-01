#!/usr/bin/env bash
# List Codex jobs: state, conversation ID, folder, latest activity. Read-only.
root="$HOME/.local/state/codex-jobs"
for job in "$root"/*"${1:-}"*/; do
  [[ -d "$job" ]] || continue
  events="$job/events.jsonl"; id=""; last=""; folder=""; latest=""
  if [[ -s "$events" ]]; then
    # fromjson? skips a half-written last line.
    id=$(jq -Rr 'fromjson? | select(.type=="thread.started").thread_id' "$events" | head -1)
    last=$(jq -Rr 'fromjson? | select(.type|test("^turn\\.")).type' "$events" | tail -1)
    latest=$(jq -Rr 'fromjson? | select(.item) | .item | (.command // .text // .tool // .type) | gsub("\\s+";" ") | .[0:120]' "$events" | tail -1)
  fi
  if [[ -n "$id" ]]; then
    log=$(find "$HOME/.codex/sessions" -name "*$id.jsonl" -print -quit 2>/dev/null)
    [[ -n "$log" ]] && folder=$(head -1 "$log" | jq -r '.payload.cwd // empty')
  fi
  pid=$(cat "$job/pid" 2>/dev/null)
  # The command check keeps a reused process number from looking alive.
  if [[ -n "$pid" ]] && ps -p "$pid" -o command= 2>/dev/null | grep -q codex; then state=running
  elif [[ "$last" == turn.completed ]]; then state=done
  elif [[ "$last" == turn.failed ]]; then state=failed
  elif [[ -n "$id" ]]; then state=interrupted
  else state="not started (see stderr.log)"; fi
  printf '%s\n  state   %s\n  id      %s\n  folder  %s\n  latest  %s\n' \
    "$(basename "$job")" "$state" "${id:--}" "${folder:--}" "${latest:--}"
done
