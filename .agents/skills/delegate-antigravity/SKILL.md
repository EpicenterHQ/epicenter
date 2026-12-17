---
name: delegate-antigravity
description: Ask Antigravity for a second opinion or hand it bounded work and check the result. Use when asked to consult Antigravity or Gemini, including “get Gemini’s take” and “have Antigravity review this”.
---

# Delegate to Antigravity

Run `agy models` and match the requested Gemini model and effort to a live
ID. For an unqualified Gemini request, choose a Gemini model explicitly.
For Antigravity alone, omit `--model` to use its default. Report an
unavailable version instead of silently switching.

From the project folder, give the agent the question, constraints and
relevant paths. For a review, request read-only analysis and no delegation.

```sh
agy --mode plan --sandbox --model "$model" --output-format json -p "$brief"
```

Keep permission checks enabled. Use `--mode accept-edits` only for requested
edits in an isolated workspace. Verify the answer or diff against the source.
