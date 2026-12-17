---
name: delegate-antigravity
description: Consult Antigravity and check the result. Use when asked to have Antigravity or Gemini answer a question, review something or do work.
---

# Delegate to Antigravity

Match Gemini requests to a live ID from `agy models`. For Antigravity
alone, omit `--model` to use its default. Run from the project folder.
For reviews, request read-only analysis without further delegation.

```sh
agy --mode plan --sandbox --model "$model" --output-format json -p "$brief"
```

Keep permission checks enabled. Use `--mode accept-edits` only for requested
edits in an isolated workspace. Verify the answer or diff against the source.
