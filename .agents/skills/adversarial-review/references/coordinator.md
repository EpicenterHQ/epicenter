# Coordinator protocol

[SKILL.md](../SKILL.md) describes your responsibility for developing the design
with the person.

## Staff and brief the reviewers

Carry forward the shared intent. If it is unsettled, develop it with the person
through [dialectic](../../dialectic/SKILL.md) before briefing reviewers.

Honor named reviewers and versions. “Adversarial review with Fable” asks
for Fable alone. “Fable and Gemini” asks for both.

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

Give reviewers the same short, neutral brief. Include the request, intended
use, requirements, verification results and open questions. Separate the
person's decisions from your assumptions. Point to the entry point, relevant
symbols, representative callers and tests you already know. Link to sources
instead of pasting whole files. For implementation reviews, show how to
inspect the task-start baseline and cumulative diff, including relevant
uncommitted and untracked work. Identify unrelated changes.

Give everyone the same challenge:

> Pursue the strongest greenfield design for this subject. Show what you would
> build and why.

Keep initial accounts private until all arrive. Where anchoring matters, let
reviewers form accounts before seeing the proposed design and its rationale.
Say when the request or visible source already reveals it.

## Run the exchange

Keep source evidence stable during each reviewer turn. Defer implementation
that depends on an unsettled design choice.

Resume the affected reviewers in their existing sessions whenever possible.
Send only what changed since their last turn, the relevant new evidence
and the question that could change the decision. Include decisions the
person made and preserve who raised each objection and why. If a fresh
session is necessary, include enough of the brief and proposal to verify
the disputed point.

## Continue after review

Explain the recommendation and remaining conditions. Carry findings into
authorized work; a review alone does not authorize implementation or changing
an explicit requirement. After implementation, use
[post-implementation-review](../../post-implementation-review/SKILL.md).
