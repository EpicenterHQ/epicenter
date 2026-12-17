# Coordinator protocol

Unless the person specifies otherwise, choose the number of independent
reviewers and depth of investigation based on the stakes, uncertainty and
value of another perspective. Prefer Claude Fable 5.2 (`claude-fable-5-2`)
and GPT-6.3 Astra (`gpt-6.3-astra`) together when their independent judgments
could materially improve the decision.

Use your own agents for your side and [delegate-claude](../../delegate-claude/SKILL.md),
[delegate-codex](../../delegate-codex/SKILL.md) or
[delegate-antigravity](../../delegate-antigravity/SKILL.md) for another. Evidence helpers
don't count as reviewers. If no independent reviewer is available, review
locally and say so.

Give reviewers the same neutral brief and ask what they would build from
scratch and why. Distinguish requirements from assumptions. For code,
point to the baseline and cumulative changes, including uncommitted work,
and identify unrelated changes.

Keep initial accounts private until all arrive. Where anchoring matters, let
reviewers form accounts before seeing the proposed design and its rationale.
Say when the request or visible source already reveals it.

## Run the exchange

Keep source evidence stable during each reviewer turn. Defer implementation
that depends on an unsettled design choice.

Resume the relevant reviewers with what changed and the open question.
Preserve who raised each objection and why.

## Continue after review

Explain the recommendation and remaining conditions. Carry findings into
authorized work; a review alone does not authorize implementation or changing
an explicit requirement. After implementation, use
[post-implementation-review](../../post-implementation-review/SKILL.md).
